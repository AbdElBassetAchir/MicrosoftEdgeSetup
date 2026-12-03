#pragma once

#include <condition_variable>
#include <deque>
#include <fstream>
#include <mutex>
#include <string>
#include <utility>
#include "shared/types.h"

namespace kit
{
	class EventLog
	{
	public:
		void setLogFile(const std::string& path);
		void append(const std::string& eventJson);
		u64 beginSequence() const;
		u64 endSequence() const;
		bool waitNext(u64 sequence, std::string& eventJson, int timeoutMs);

	private:
		mutable std::mutex m_mutex;
		std::condition_variable m_condition;
		std::deque<std::pair<u64, std::string>> m_events;
		u64 m_beginSequence = 0;
		u64 m_endSequence = 0;
		std::ofstream m_file;
		bool m_fileEnabled = false;
	};
}
