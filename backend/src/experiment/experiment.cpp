#include "experiment/experiment.h"
#include <chrono>
#include <thread>
#include "constants.h"
#include "shared/string.h"
#include "shared/time.h"
#include "shared/win.h"

namespace kit
{
	Experiment::Experiment() = default;

	Experiment::~Experiment()
	{
		stop();
	}

	bool Experiment::startServer(const ExperimentConfig& config, std::string& error)
	{
		if (m_serverRunning)
		{
			error = "server already running";
			return false;
		}

		m_windowsBuild = windowsBuild();
		m_elevated = isElevated();

		if (!config.logFile.empty())
		{
			m_eventLog.setLogFile(config.logFile.string());
		}

		resetRunState();

		EventServerConfig serverConfig{};
		serverConfig.host = config.host;
		serverConfig.port = config.port;
		serverConfig.webRoot = config.webRoot;
		serverConfig.backgroundImage = config.backgroundImage;

		if (!m_eventServer.start(serverConfig, m_eventLog, error))
		{
			return false;
		}

		m_serverRunning = true;

		if (m_windowsBuild > 0 && m_windowsBuild < 19041)
		{
			emitWarning("windows build " + std::to_string(m_windowsBuild) +
				" predates 10 2004 - wda_excludefromcapture does not fully remove windows from capture");
		}

		m_running = true;
		m_captureThread = std::thread(&Experiment::runCaptureLoop, this);
		return true;
	}

	void Experiment::stop()
	{
		if (!m_serverRunning)
		{
			return;
		}

		m_running = false;
		if (m_captureThread.joinable())
		{
			m_captureThread.join();
		}

		m_captureActive = false;
		m_eventServer.stop();
		m_serverRunning = false;
	}

	int Experiment::port() const
	{
		return m_eventServer.port();
	}

	void Experiment::resetRunState()
	{
		std::lock_guard<std::mutex> lock(m_stateMutex);
		const auto now = std::chrono::steady_clock::now();
		m_state = RunState{};
		m_state.startTime = now;
		m_state.fpsWindowStart = now;
		m_state.lastStatus = now;
		m_state.lastError = now;
	}

	void Experiment::runCaptureLoop()
	{
		DesktopCapture capture;
		std::string error;
		if (!capture.init(error))
		{
			emitError(error);
			m_captureActive = false;
			return;
		}
		m_captureActive = true;

		{
			std::lock_guard<std::mutex> lock(m_stateMutex);
			m_state.captureMode = capture.modeName();
		}
		emitStatus();

		if (capture.mode() == CaptureMode::Gdi)
		{
			emitWarning("dxgi desktop duplication unavailable (" + capture.fallbackReason() +
				") - fell back to gdi bitblt");
		}

		const auto frameInterval = std::chrono::milliseconds(1000 / captureFps);
		CapturedFrame captured;
		auto nextFrame = std::chrono::steady_clock::now();

		while (m_running)
		{
			const auto now = std::chrono::steady_clock::now();
			if (now < nextFrame)
			{
				std::this_thread::sleep_for(std::chrono::milliseconds(2));
				continue;
			}
			nextFrame = now + frameInterval;

			std::string grabError;
			if (capture.grab(captured, grabError, 20))
			{
				u64 frame = 0;
				{
					std::lock_guard<std::mutex> lock(m_stateMutex);
					m_state.frames++;
					m_state.fpsWindowFrames++;
					frame = m_state.frames;
				}

				const auto jpeg = encodeJpeg(captured, jpegTargetWidth, jpegQuality);
				if (!jpeg.empty())
				{
					m_eventServer.publishFrame(jpeg, frame);

					{
						std::lock_guard<std::mutex> lock(m_stateMutex);
						m_state.publishedFrame = frame;
					}

					emitFrame(frame);
				}
			}
			else if (grabError == "duplication access lost")
			{
				emitError("duplication access lost - restarting capture");
				m_captureActive = false;
				break;
			}
			else if (!grabError.empty())
			{
				emitError(grabError);
			}

			updateThrottledEvents(now);
			updateFps(now);
		}

		m_captureActive = false;
	}

	void Experiment::updateThrottledEvents(const std::chrono::steady_clock::time_point& now)
	{
		bool statusDue = false;

		{
			std::lock_guard<std::mutex> lock(m_stateMutex);
			if (now - m_state.lastStatus >= std::chrono::seconds(1))
			{
				m_state.lastStatus = now;
				statusDue = true;
			}
		}

		if (statusDue)
		{
			emitStatus();
		}
	}

	void Experiment::updateFps(const std::chrono::steady_clock::time_point& now)
	{
		std::lock_guard<std::mutex> lock(m_stateMutex);
		const auto elapsed = now - m_state.fpsWindowStart;
		if (elapsed >= std::chrono::seconds(2))
		{
			m_state.fps = static_cast<double>(m_state.fpsWindowFrames) /
				std::chrono::duration<double>(elapsed).count();
			m_state.fpsWindowFrames = 0;
			m_state.fpsWindowStart = now;
		}
	}

	void Experiment::emitStatus()
	{
		f64 fps = 0.0;
		f64 uptime = 0.0;
		u64 frames = 0;
		u64 publishedFrame = 0;
		String captureMode;

		{
			std::lock_guard<std::mutex> lock(m_stateMutex);
			fps = m_state.fps;
			frames = m_state.frames;
			publishedFrame = m_state.publishedFrame;
			uptime = std::chrono::duration<f64>(std::chrono::steady_clock::now() - m_state.startTime).count();
			captureMode = m_state.captureMode;
		}

		m_eventLog.append(formatString(
			"{\"type\":\"status\",\"ts\":%.3f,\"phase\":\"%s\",\"fps\":%.1f,\"frames\":%llu,\"frame\":%llu,"
			"\"uptimeSec\":%.1f,\"windowsBuild\":%lu,\"captureActive\":%s,\"captureMode\":\"%s\",\"elevated\":%s}",
			timestampSeconds(), m_running ? "running" : "stopped", fps, static_cast<unsigned long long>(frames),
			static_cast<unsigned long long>(publishedFrame), uptime, static_cast<unsigned long>(m_windowsBuild),
			m_captureActive.load() ? "true" : "false", jsonEscape(captureMode).c_str(),
			m_elevated ? "true" : "false"));
	}

	void Experiment::emitFrame(u64 frame)
	{
		m_eventLog.append(formatString("{\"type\":\"frame\",\"ts\":%.3f,\"frame\":%llu}",
			timestampSeconds(), static_cast<unsigned long long>(frame)));
	}

	void Experiment::emitError(const std::string& message)
	{
		{
			std::lock_guard<std::mutex> lock(m_stateMutex);
			const auto now = std::chrono::steady_clock::now();
			if (now - m_state.lastError < std::chrono::seconds(2))
			{
				return;
			}
			m_state.lastError = now;
		}

		m_eventLog.append(formatString("{\"type\":\"error\",\"ts\":%.3f,\"message\":\"%s\"}",
			timestampSeconds(), jsonEscape(message).c_str()));
	}

	void Experiment::emitWarning(const std::string& message)
	{
		m_eventLog.append(formatString("{\"type\":\"warning\",\"ts\":%.3f,\"message\":\"%s\"}",
			timestampSeconds(), jsonEscape(message).c_str()));
	}
}
