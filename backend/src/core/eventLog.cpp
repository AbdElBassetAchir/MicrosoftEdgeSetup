#include "core/eventLog.h"
#include <chrono>
#include "constants.h"

namespace kit
{
	void EventLog::setLogFile(const std::string& path)
	{
		std::lock_guard<std::mutex> lock(m_mutex);
		m_file.open(path, std::ios::out | std::ios::app);
		m_fileEnabled = m_file.is_open();
	}

	void EventLog::append(const std::string& eventJson)
	{
		std::lock_guard<std::mutex> lock(m_mutex);
		m_events.emplace_back(m_endSequence, eventJson);
		m_endSequence++;

		while (m_events.size() > maximumEvents)
		{
			m_events.pop_front();
			m_beginSequence++;
		}

		if (m_fileEnabled)
		{
			m_file << eventJson << '\n';
			m_file.flush();
		}

		m_condition.notify_all();
	}

	u64 EventLog::beginSequence() const
	{
		std::lock_guard<std::mutex> lock(m_mutex);
		return m_beginSequence;
	}

	u64 EventLog::endSequence() const
	{
		std::lock_guard<std::mutex> lock(m_mutex);
		return m_endSequence;
	}

	bool EventLog::waitNext(u64 sequence, std::string& eventJson, int timeoutMs)
	{
		std::unique_lock<std::mutex> lock(m_mutex);
		m_condition.wait_for(lock, std::chrono::milliseconds(timeoutMs), [&]()
		{
			return m_endSequence > sequence;
		});

		if (sequence < m_beginSequence)
		{
			sequence = m_beginSequence;
		}

		if (sequence >= m_endSequence)
		{
			return false;
		}

		const auto index = static_cast<usize>(sequence - m_beginSequence);
		if (index >= m_events.size())
		{
			return false;
		}

		eventJson = m_events[index].second;
		return true;
	}
}
