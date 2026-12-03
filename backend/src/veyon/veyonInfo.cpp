#include "veyon/veyonInfo.h"
#include <winsock2.h>
#include <windows.h>
#include <iphlpapi.h>
#include <psapi.h>
#include <tlhelp32.h>
#include <vector>
#include "shared/string.h"

namespace
{
	const wchar_t* veyonRegistryKey = L"SOFTWARE\\Veyon Solutions\\Veyon";
	const wchar_t* veyonConfigPath = L"C:\\ProgramData\\Veyon\\veyon.ini";

	struct ProcessEntry
	{
		kit::u32 pid = 0;
		kit::u32 parent = 0;
		kit::u64 memoryKB = 0;
		kit::u64 started = 0;
		kit::String name;
		kit::String path;
	};

	kit::String toLower(kit::String value)
	{
		for (auto& character : value)
		{
			character = static_cast<char>(std::tolower(static_cast<unsigned char>(character)));
		}

		return value;
	}

	bool isVeyon(const kit::String& name)
	{
		return toLower(name).find("veyon") != kit::String::npos;
	}

	std::vector<ProcessEntry> veyonProcesses()
	{
		std::vector<ProcessEntry> processes;
		const HANDLE snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);

		if (snapshot == INVALID_HANDLE_VALUE)
		{
			return processes;
		}

		PROCESSENTRY32W entry{};
		entry.dwSize = sizeof(entry);

		if (Process32FirstW(snapshot, &entry))
		{
			do
			{
				const kit::String name = kit::toUtf8(entry.szExeFile);

				if (!isVeyon(name))
				{
					continue;
				}

				ProcessEntry process;
				process.pid = entry.th32ProcessID;
				process.parent = entry.th32ParentProcessID;
				process.name = name;

				HANDLE handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, process.pid);

				if (handle != nullptr)
				{
					wchar_t path[MAX_PATH]{};
					DWORD size = MAX_PATH;

					if (QueryFullProcessImageNameW(handle, 0, path, &size))
					{
						process.path = kit::toUtf8(path);
					}

					CloseHandle(handle);
				}

				handle = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, FALSE, process.pid);

				if (handle != nullptr)
				{
					PROCESS_MEMORY_COUNTERS counters{};

					if (GetProcessMemoryInfo(handle, &counters, sizeof(counters)))
					{
						process.memoryKB = counters.WorkingSetSize / 1024;
					}

					FILETIME creation{}, exitTime{}, kernel{}, user{};

					if (GetProcessTimes(handle, &creation, &exitTime, &kernel, &user))
					{
						ULARGE_INTEGER ticks{};
						ticks.LowPart = creation.dwLowDateTime;
						ticks.HighPart = creation.dwHighDateTime;
						process.started = ticks.QuadPart / 10000000ULL - 11644473600ULL;
					}

					CloseHandle(handle);
				}

				processes.push_back(process);
			}
			while (Process32NextW(snapshot, &entry));
		}

		CloseHandle(snapshot);
		processes.shrink_to_fit();
		return processes;
	}

	kit::String serviceStateName(DWORD state)
	{
		switch (state)
		{
		case SERVICE_RUNNING: return "in esecuzione";
		case SERVICE_STOPPED: return "fermo";
		case SERVICE_START_PENDING: return "in avvio";
		case SERVICE_STOP_PENDING: return "in arresto";
		case SERVICE_PAUSED: return "in pausa";
		case SERVICE_PAUSE_PENDING: return "in pausa";
		case SERVICE_CONTINUE_PENDING: return "in ripresa";
		default: return "sconosciuto";
		}
	}

	kit::String serviceStartName(DWORD startType)
	{
		switch (startType)
		{
		case SERVICE_AUTO_START: return "automatico";
		case SERVICE_DEMAND_START: return "manuale";
		case SERVICE_DISABLED: return "disabilitato";
		case SERVICE_BOOT_START: return "boot";
		case SERVICE_SYSTEM_START: return "sistema";
		default: return "sconosciuto";
		}
	}

	kit::String veyonServiceJson()
	{
		const SC_HANDLE manager = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_ENUMERATE_SERVICE);

		if (manager == nullptr)
		{
			return {};
		}

		DWORD bytesNeeded = 0;
		DWORD servicesCount = 0;
		DWORD resumeHandle = 0;
		EnumServicesStatusExW(manager, SC_ENUM_PROCESS_INFO, SERVICE_WIN32, SERVICE_STATE_ALL, nullptr, 0,
			&bytesNeeded, &servicesCount, &resumeHandle, nullptr);

		kit::String json;
		std::vector<kit::u8> buffer(bytesNeeded);

		if (!buffer.empty() && EnumServicesStatusExW(manager, SC_ENUM_PROCESS_INFO, SERVICE_WIN32, SERVICE_STATE_ALL,
			buffer.data(), static_cast<DWORD>(buffer.size()), &bytesNeeded, &servicesCount, &resumeHandle, nullptr))
		{
			const auto* services = reinterpret_cast<const ENUM_SERVICE_STATUS_PROCESSW*>(buffer.data());

			for (DWORD index = 0; index < servicesCount; index++)
			{
				const auto& service = services[index];

				if (!isVeyon(kit::toUtf8(service.lpServiceName)) && !isVeyon(kit::toUtf8(service.lpDisplayName)))
				{
					continue;
				}

				const SC_HANDLE handle = OpenServiceW(manager, service.lpServiceName, SERVICE_QUERY_CONFIG);

				if (handle == nullptr)
				{
					continue;
				}

				DWORD configBytes = 0;
				QueryServiceConfigW(handle, nullptr, 0, &configBytes);
				std::vector<kit::u8> configBuffer(configBytes);
				DWORD startType = 0;

				if (!configBuffer.empty() && QueryServiceConfigW(handle,
					reinterpret_cast<QUERY_SERVICE_CONFIGW*>(configBuffer.data()), configBytes, &configBytes))
				{
					startType = reinterpret_cast<const QUERY_SERVICE_CONFIGW*>(configBuffer.data())->dwStartType;
				}

				CloseServiceHandle(handle);

				if (!json.empty())
				{
					json += ",";
				}

				json += "{\"name\":\"" + kit::jsonEscape(kit::toUtf8(service.lpServiceName)) +
					"\",\"display\":\"" + kit::jsonEscape(kit::toUtf8(service.lpDisplayName)) +
					"\",\"state\":\"" + serviceStateName(service.ServiceStatusProcess.dwCurrentState) +
					"\",\"start\":\"" + serviceStartName(startType) + "\"}";
			}
		}

		CloseServiceHandle(manager);
		return json;
	}

	kit::String veyonInstallJson()
	{
		HKEY key = nullptr;

		if (RegOpenKeyExW(HKEY_LOCAL_MACHINE, veyonRegistryKey, 0, KEY_READ | KEY_WOW64_64KEY, &key) != ERROR_SUCCESS)
		{
			return {};
		}

		kit::String json;
		wchar_t name[512]{};
		BYTE data[2048]{};
		DWORD nameSize = 0;
		DWORD dataSize = 0;
		DWORD type = 0;

		for (DWORD index = 0; ; index++)
		{
			nameSize = 512;
			dataSize = sizeof(data);

			const LSTATUS status = RegEnumValueW(key, index, name, &nameSize, nullptr, &type, data, &dataSize);

			if (status == ERROR_NO_MORE_ITEMS)
			{
				break;
			}

			if (status != ERROR_SUCCESS || (type != REG_SZ && type != REG_EXPAND_SZ))
			{
				continue;
			}

			const kit::WString value = reinterpret_cast<const wchar_t*>(data);

			if (!json.empty())
			{
				json += ",";
			}

			json += "\"" + kit::jsonEscape(kit::toUtf8(name)) + "\":\"" + kit::jsonEscape(kit::toUtf8(value)) + "\"";
		}

		RegCloseKey(key);
		return json;
	}

	kit::String portStateName(DWORD state)
	{
		switch (state)
		{
		case MIB_TCP_STATE_LISTEN: return "in ascolto";
		case MIB_TCP_STATE_ESTAB: return "connesso";
		case MIB_TCP_STATE_SYN_SENT: return "connessione";
		case MIB_TCP_STATE_SYN_RCVD: return "connessione";
		case MIB_TCP_STATE_FIN_WAIT1: return "chiusura";
		case MIB_TCP_STATE_FIN_WAIT2: return "chiusura";
		case MIB_TCP_STATE_CLOSE_WAIT: return "chiusura";
		case MIB_TCP_STATE_CLOSING: return "chiusura";
		case MIB_TCP_STATE_LAST_ACK: return "chiusura";
		case MIB_TCP_STATE_TIME_WAIT: return "attesa";
		case MIB_TCP_STATE_DELETE_TCB: return "delete";
		default: return "sconosciuto";
		}
	}

	kit::String ipv4String(DWORD address)
	{
		return kit::formatString("%u.%u.%u.%u", address & 0xFF, (address >> 8) & 0xFF,
			(address >> 16) & 0xFF, (address >> 24) & 0xFF);
	}

	kit::String veyonPortsJson(const std::vector<ProcessEntry>& processes)
	{
		DWORD size = 0;

		if (GetExtendedTcpTable(nullptr, &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_ALL, 0) != ERROR_INSUFFICIENT_BUFFER)
		{
			return {};
		}

		std::vector<kit::u8> buffer(size);
		const auto result = GetExtendedTcpTable(buffer.data(), &size, FALSE, AF_INET, TCP_TABLE_OWNER_PID_ALL, 0);

		if (result != NO_ERROR || size < sizeof(MIB_TCPTABLE_OWNER_PID))
		{
			return {};
		}

		const auto* table = reinterpret_cast<const MIB_TCPTABLE_OWNER_PID*>(buffer.data());
		kit::String json;

		for (DWORD index = 0; index < table->dwNumEntries; index++)
		{
			const auto& row = table->table[index];
			const kit::String* name = nullptr;

			for (const auto& process : processes)
			{
				if (process.pid == row.dwOwningPid)
				{
					name = &process.name;
					break;
				}
			}

			if (name == nullptr)
			{
				continue;
			}

			if (!json.empty())
			{
				json += ",";
			}

			const DWORD localPort = ((row.dwLocalPort & 0xFF) << 8) | ((row.dwLocalPort >> 8) & 0xFF);
			const DWORD remotePort = ((row.dwRemotePort & 0xFF) << 8) | ((row.dwRemotePort >> 8) & 0xFF);

			json += "{\"protocol\":\"tcp\",\"local\":\"" + ipv4String(row.dwLocalAddr) + ":" +
				std::to_string(localPort) + "\",\"remote\":\"" +
				(remotePort == 0 ? kit::String("-") : ipv4String(row.dwRemoteAddr) + ":" + std::to_string(remotePort)) +
				"\",\"state\":\"" + portStateName(row.dwState) + "\",\"pid\":" + std::to_string(row.dwOwningPid) +
				",\"name\":\"" + kit::jsonEscape(*name) + "\"}";
		}

		return json;
	}
}

namespace kit
{
	String veyonJson()
	{
		const auto processes = veyonProcesses();
		const bool running = !processes.empty();

		String processJson;

		for (const auto& process : processes)
		{
			if (!processJson.empty())
			{
				processJson += ",";
			}

			processJson += "{\"pid\":" + std::to_string(process.pid) +
				",\"parent\":" + std::to_string(process.parent) +
				",\"memoryKB\":" + std::to_string(process.memoryKB) +
				",\"started\":" + std::to_string(process.started) +
				",\"name\":\"" + jsonEscape(process.name) +
				"\",\"path\":\"" + jsonEscape(process.path) + "\"}";
		}

		const HANDLE config = CreateFileW(veyonConfigPath, GENERIC_READ, FILE_SHARE_READ, nullptr, OPEN_EXISTING,
			FILE_ATTRIBUTE_NORMAL, nullptr);
		const bool configReadable = config != INVALID_HANDLE_VALUE;

		if (configReadable)
		{
			CloseHandle(config);
		}

		return "{\"running\":" + String(running ? "true" : "false") +
			",\"processes\":[" + processJson + "]" +
			",\"service\":[" + veyonServiceJson() + "]" +
			",\"ports\":[" + veyonPortsJson(processes) + "]" +
			",\"install\":{" + veyonInstallJson() + "}" +
			",\"config\":{\"path\":\"" + jsonEscape(toUtf8(veyonConfigPath)) +
			"\",\"readable\":" + String(configReadable ? "true" : "false") + "}}";
	}
}
