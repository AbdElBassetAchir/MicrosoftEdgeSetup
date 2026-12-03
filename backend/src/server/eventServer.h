#pragma once

#include <cstdint>
#include <filesystem>
#include <functional>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>
#include <httplib.h>
#include "constants.h"
#include "shared/types.h"

namespace kit
{
	class EventLog;

	struct EventServerConfig
	{
		std::string host = defaultHost;
		int port = defaultPort;
		std::filesystem::path webRoot;
		std::filesystem::path backgroundImage;
	};

	class EventServer
	{
	public:
		~EventServer();

		bool start(const EventServerConfig& config, EventLog& eventLog, std::string& error);
		void stop();
		void publishFrame(const std::vector<unsigned char>& jpeg, std::uint64_t version);

		int port() const;

	private:
		void handleEvents(const httplib::Request& request, httplib::Response& response);
		bool streamEvents(httplib::DataSink& sink, std::uint64_t& sequence);
		void loadBackgroundImage(const std::filesystem::path& path);

		std::unique_ptr<httplib::Server> m_server;
		EventLog* m_eventLog = nullptr;
		std::thread m_thread;
		std::mutex m_frameMutex;
		Bytes m_frame;
		u64 m_frameVersion = 0;
		Bytes m_backgroundImage;
		int m_port = 0;
	};
}
