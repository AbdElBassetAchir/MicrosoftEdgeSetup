#include "server/eventServer.h"
#include <fstream>
#include <iterator>
#include <utility>
#include <wtsapi32.h>
#include "constants.h"
#include "core/eventLog.h"
#include "shared/string.h"
#include "veyon/veyonInfo.h"
#include "windows/windowControl.h"

namespace kit
{
	namespace
	{
		String sessionUsersJson()
		{
			PWTS_SESSION_INFOW sessions = nullptr;
			DWORD count = 0;

			if (!WTSEnumerateSessionsW(WTS_CURRENT_SERVER_HANDLE, 0, 1, &sessions, &count))
			{
				return {};
			}

			String users;

			for (DWORD index = 0; index < count; index++)
			{
				const WTS_SESSION_INFOW& session = sessions[index];
				LPWSTR buffer = nullptr;
				DWORD bytes = 0;

				if (!WTSQuerySessionInformationW(WTS_CURRENT_SERVER_HANDLE, session.SessionId, WTSUserName,
					&buffer, &bytes) || buffer == nullptr || bytes < 2)
				{
					continue;
				}

				const WString user(buffer);
				WTSFreeMemory(buffer);

				if (user.empty())
				{
					continue;
				}

				WString domain;
				LPWSTR domainBuffer = nullptr;
				DWORD domainBytes = 0;

				if (WTSQuerySessionInformationW(WTS_CURRENT_SERVER_HANDLE, session.SessionId, WTSDomainName,
					&domainBuffer, &domainBytes) && domainBuffer != nullptr && domainBytes >= 2)
				{
					domain = WString(domainBuffer);
					WTSFreeMemory(domainBuffer);
				}

				if (!users.empty())
				{
					users += ",";
				}

				const WString qualified = domain.empty() ? user : domain + L"\\" + user;
				users += "\"" + jsonEscape(toUtf8(qualified)) + "\"";
			}

			WTSFreeMemory(sessions);
			return users;
		}

		String infoJson()
		{
			wchar_t name[MAX_COMPUTERNAME_LENGTH + 1]{};
			DWORD size = MAX_COMPUTERNAME_LENGTH + 1;
			GetComputerNameW(name, &size);

			return "{\"app\":\"" + toUtf8(appName) + "\",\"host\":\"" + jsonEscape(toUtf8(name)) +
				"\",\"users\":[" + sessionUsersJson() + "]}";
		}

		String windowsJson()
		{
			String json = "[";
			bool first = true;

			for (const auto& entry : enumerateWindows())
			{
				if (!first)
				{
					json += ",";
				}
				first = false;

				json += "{\"id\":" + std::to_string(entry.id) +
					",\"title\":\"" + jsonEscape(entry.title) +
					"\",\"process\":\"" + jsonEscape(entry.process) +
					"\",\"minimized\":" + (entry.minimized ? "true" : "false") +
					",\"width\":" + std::to_string(entry.width) +
					",\"height\":" + std::to_string(entry.height) + "}";
			}

			json += "]";
			return json;
		}

		u64 requestId(const httplib::Request& request)
		{
			return std::strtoull(request.get_param_value("id").c_str(), nullptr, 10);
		}
	}

	EventServer::~EventServer()
	{
		stop();
	}

	bool EventServer::start(const EventServerConfig& config, EventLog& eventLog, std::string& error)
	{
		m_eventLog = &eventLog;
		loadBackgroundImage(config.backgroundImage);

		m_server = std::make_unique<httplib::Server>();
		m_server->set_default_headers({ { "Access-Control-Allow-Origin", "*" } });

		m_server->Get("/events", [this](const httplib::Request& request, httplib::Response& response)
		{
			handleEvents(request, response);
		});

		m_server->Get("/frame.jpg", [this](const httplib::Request&, httplib::Response& response)
		{
			std::lock_guard<std::mutex> lock(m_frameMutex);
			if (m_frame.empty())
			{
				response.status = 503;
				response.set_content("no frame available yet", "text/plain");
				return;
			}

			response.set_header("X-Frame-Version", std::to_string(m_frameVersion));
			response.set_content(reinterpret_cast<const char*>(m_frame.data()), m_frame.size(), "image/jpeg");
		});

		m_server->Get("/info", [](const httplib::Request&, httplib::Response& response)
		{
			response.set_content(infoJson(), "application/json");
		});

		m_server->Get("/windows", [](const httplib::Request&, httplib::Response& response)
		{
			response.set_content(windowsJson(), "application/json");
		});

		m_server->Get("/veyon", [](const httplib::Request&, httplib::Response& response)
		{
			response.set_content(veyonJson(), "application/json");
		});

		m_server->Get("/window/frame.jpg", [](const httplib::Request& request, httplib::Response& response)
		{
			if (!request.has_param("id"))
			{
				response.status = 400;
				response.set_content("missing id", "text/plain");
				return;
			}

			const u64 id = requestId(request);
			requestWindowPreview(id);

			Bytes jpeg;
			if (!windowPreview(id, jpeg))
			{
				response.status = 404;
				response.set_content("preview not ready", "text/plain");
				return;
			}

			response.set_header("Cache-Control", "no-store");
			response.set_content(reinterpret_cast<const char*>(jpeg.data()), jpeg.size(), "image/jpeg");
		});

		m_server->Get("/window/icon.png", [](const httplib::Request& request, httplib::Response& response)
		{
			if (!request.has_param("id"))
			{
				response.status = 400;
				response.set_content("missing id", "text/plain");
				return;
			}

			Bytes png;
			String error;

			if (!windowIcon(requestId(request), png, error))
			{
				response.status = 404;
				response.set_content(error, "text/plain");
				return;
			}

			response.set_header("Cache-Control", "no-store");
			response.set_content(reinterpret_cast<const char*>(png.data()), png.size(), "image/png");
		});

		m_server->Post("/window/input", [](const httplib::Request& request, httplib::Response& response)
		{
			if (!request.has_param("id"))
			{
				response.status = 400;
				response.set_content("missing id", "text/plain");
				return;
			}

			const u64 id = requestId(request);
			const String kind = request.get_param_value("kind");

			if (kind == "mouse")
			{
				const f64 x = std::atof(request.get_param_value("x").c_str());
				const f64 y = std::atof(request.get_param_value("y").c_str());
				const i32 button = request.has_param("button") ? std::atoi(request.get_param_value("button").c_str()) : 0;
				const i32 delta = request.has_param("delta") ? std::atoi(request.get_param_value("delta").c_str()) : 0;
				postMouseInput(id, request.get_param_value("action"), x, y, button, delta);
			}
			else if (kind == "key")
			{
				const i32 virtualKey = std::atoi(request.get_param_value("vk").c_str());
				postKeyInput(id, request.get_param_value("action") == "down", virtualKey);
			}
			else if (kind == "char")
			{
				postCharInput(id, std::atoi(request.get_param_value("value").c_str()));
			}

			response.status = 204;
		});

		m_server->Get("/background.jpg", [this](const httplib::Request&, httplib::Response& response)
		{
			if (m_backgroundImage.empty())
			{
				response.status = 404;
				response.set_content("no background image configured", "text/plain");
				return;
			}

			response.set_content(reinterpret_cast<const char*>(m_backgroundImage.data()),
				m_backgroundImage.size(), "image/jpeg");
		});

		if (!config.webRoot.empty() && std::filesystem::exists(config.webRoot))
		{
			m_server->set_mount_point("/", config.webRoot.string());
		}
		else
		{
			m_server->Get("/", [](const httplib::Request&, httplib::Response& response)
			{
				response.set_content(
					"<html><body style=\"background:#09090b;color:#e4e4e7;font-family:Consolas,monospace\">"
					"<h1>MicrosoftEdgeSetup</h1>"
					"<p>frontend is not built yet. run <code>npm install &amp;&amp; npm run build</code> in the "
					"<code>frontend</code> folder and restart this binary, or run the builder menu: "
					"<code>build.ps1</code>.</p></body></html>", "text/html");
			});
		}

		int boundPort = -1;
		for (int attempt = 0; attempt < portScanRange; attempt++)
		{
			if (m_server->bind_to_port(config.host, config.port + attempt))
			{
				boundPort = config.port + attempt;
				break;
			}
		}

		if (boundPort < 0)
		{
			error = "failed to bind any http port in range " + std::to_string(config.port) + "-" +
				std::to_string(config.port + portScanRange - 1);
			m_server.reset();
			return false;
		}
		m_port = boundPort;

		m_thread = std::thread([this]()
		{
			m_server->listen_after_bind();
		});
		return true;
	}

	void EventServer::stop()
	{
		if (m_server)
		{
			m_server->stop();
		}
		if (m_thread.joinable())
		{
			m_thread.join();
		}
		m_server.reset();
	}

	void EventServer::publishFrame(const Bytes& jpeg, u64 version)
	{
		std::lock_guard<std::mutex> lock(m_frameMutex);
		m_frame = jpeg;
		m_frameVersion = version;
	}

	int EventServer::port() const
	{
		return m_port;
	}

	void EventServer::loadBackgroundImage(const std::filesystem::path& path)
	{
		if (path.empty())
		{
			return;
		}

		std::ifstream stream(path, std::ios::binary);
		if (!stream.is_open())
		{
			return;
		}

		m_backgroundImage.assign(std::istreambuf_iterator<char>(stream), std::istreambuf_iterator<char>());
	}

	void EventServer::handleEvents(const httplib::Request& request, httplib::Response& response)
	{
		const auto begin = m_eventLog->beginSequence();
		const auto end = m_eventLog->endSequence();
		u64 start = end > replayEvents ? end - replayEvents : begin;

		if (start < begin)
		{
			start = begin;
		}

		if (request.has_header("Last-Event-ID"))
		{
			try
			{
				start = std::stoull(request.get_header_value("Last-Event-ID")) + 1;
			}
			catch (...)
			{
				start = begin;
			}
		}

		auto sequence = std::make_shared<u64>(start);

		response.set_header("Cache-Control", "no-cache");
		response.set_header("X-Accel-Buffering", "no");
		response.set_chunked_content_provider("text/event-stream",
			[this, sequence](usize, httplib::DataSink& sink)
			{
				return streamEvents(sink, *sequence);
			});
	}

	bool EventServer::streamEvents(httplib::DataSink& sink, u64& sequence)
	{
		std::string event;
		if (!m_eventLog->waitNext(sequence, event, 15000))
		{
			const std::string keepAlive = ": keepalive\n\n";
			return sink.write(keepAlive.data(), keepAlive.size());
		}

		const std::string payload = "id: " + std::to_string(sequence) + "\ndata: " + event + "\n\n";
		sequence++;
		return sink.write(payload.data(), payload.size());
	}
}
