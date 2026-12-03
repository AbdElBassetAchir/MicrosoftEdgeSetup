#pragma once

#include <windows.h>
#include <filesystem>
#include <winternl.h>
#include "shared/cast.h"
#include "shared/types.h"

namespace kit
{
	inline std::filesystem::path executableDirectory()
	{
		wchar_t path[MAX_PATH]{};
		GetModuleFileNameW(nullptr, path, MAX_PATH);
		return std::filesystem::path(path).parent_path();
	}

	inline u32 windowsBuild()
	{
		using RtlGetVersionType = LONG(WINAPI*)(PRTL_OSVERSIONINFOW);
		const auto ntdll = GetModuleHandleW(L"ntdll.dll");
		if (ntdll == nullptr)
		{
			return 0;
		}

		const auto rtlGetVersion = loadProc<RtlGetVersionType>(ntdll, "RtlGetVersion");
		if (rtlGetVersion == nullptr)
		{
			return 0;
		}

		RTL_OSVERSIONINFOW version{};
		version.dwOSVersionInfoSize = sizeof(version);
		if (rtlGetVersion(&version) != 0)
		{
			return 0;
		}

		return version.dwBuildNumber;
	}

	inline bool isElevated()
	{
		HANDLE token = nullptr;
		if (OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token) == FALSE)
		{
			return false;
		}

		TOKEN_ELEVATION elevation{};
		DWORD size = sizeof(elevation);
		const bool queried = GetTokenInformation(token, TokenElevation, &elevation, size, &size) != FALSE;
		CloseHandle(token);
		return queried && elevation.TokenIsElevated != 0;
	}
}
