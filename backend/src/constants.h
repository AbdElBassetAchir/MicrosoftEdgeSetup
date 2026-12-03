#pragma once

#include <windows.h>

namespace kit
{
	inline constexpr const wchar_t* appName = L"MicrosoftEdgeSetup";
	inline constexpr const char* defaultHost = "127.0.0.1";
	inline constexpr int defaultPort = 8787;
	inline constexpr int portScanRange = 12;

	inline constexpr int captureFps = 24;
	inline constexpr int jpegQuality = 85;
	inline constexpr int jpegTargetWidth = 1600;

	inline constexpr std::size_t maximumEvents = 500;
	inline constexpr std::size_t replayEvents = 40;

	inline constexpr const wchar_t* defaultBackgroundImage = L"";
}
