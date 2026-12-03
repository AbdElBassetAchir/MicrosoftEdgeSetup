#pragma once

#include <windows.h>
#include <atomic>
#include <chrono>
#include <filesystem>
#include <mutex>
#include <string>
#include <thread>
#include "capture/desktopCapture.h"
#include "core/eventLog.h"
#include "server/eventServer.h"
#include "shared/types.h"

namespace kit
{
	struct ExperimentConfig
	{
		std::string host = defaultHost;
		int port = defaultPort;
		std::filesystem::path webRoot;
		std::filesystem::path backgroundImage;
		std::filesystem::path logFile;
	};

	class Experiment
	{
	public:
		Experiment();
		~Experiment();

		bool startServer(const ExperimentConfig& config, std::string& error);
		void stop();
		int port() const;

	private:
		struct RunState
		{
			std::chrono::steady_clock::time_point startTime{};
			std::chrono::steady_clock::time_point fpsWindowStart{};
			std::chrono::steady_clock::time_point lastStatus{};
			std::chrono::steady_clock::time_point lastError{};
			u64 frames = 0;
			u64 publishedFrame = 0;
			u64 fpsWindowFrames = 0;
			f64 fps = 0.0;
			String captureMode = "idle";
		};

		void resetRunState();
		void runCaptureLoop();
		void updateThrottledEvents(const std::chrono::steady_clock::time_point& now);
		void updateFps(const std::chrono::steady_clock::time_point& now);
		void emitStatus();
		void emitFrame(u64 frame);
		void emitError(const String& message);
		void emitWarning(const String& message);

		EventLog m_eventLog;
		EventServer m_eventServer;
		std::thread m_captureThread;
		std::mutex m_stateMutex;
		RunState m_state;
		std::atomic<bool> m_running{false};
		std::atomic<bool> m_captureActive{false};
		bool m_serverRunning = false;
		u32 m_windowsBuild = 0;
		bool m_elevated = false;
	};
}
