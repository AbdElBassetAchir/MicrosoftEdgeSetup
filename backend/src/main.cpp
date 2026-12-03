#include <windows.h>
#include <iostream>
#include <string>
#include "constants.h"
#include "experiment/experiment.h"
#include "shared/win.h"

namespace
{
	std::atomic<bool> g_stopRequested{false};
	DWORD g_mainThreadId = 0;

	BOOL WINAPI consoleHandler(DWORD type)
	{
		if (type == CTRL_C_EVENT || type == CTRL_BREAK_EVENT || type == CTRL_CLOSE_EVENT)
		{
			g_stopRequested = true;
			if (g_mainThreadId != 0)
			{
				PostThreadMessageW(g_mainThreadId, WM_QUIT, 0, 0);
			}
			return TRUE;
		}
		return FALSE;
	}

	void printUsage()
	{
		std::cout
			<< "MicrosoftEdgeSetup - live dxgi capture viewer\n\n"
			<< "usage: MicrosoftEdgeSetup [options]\n\n"
			<< "  --host <address>      http bind address (default " << kit::defaultHost << ")\n"
			<< "  --port <port>         http port, falls back to the next 11 ports when busy (default "
			<< kit::defaultPort << ")\n"
			<< "  --webroot <path>      path to the built frontend (auto-discovered by default)\n"
			<< "  --background <path>   background image (pass \"none\" to disable)\n"
			<< "  --logfile <path>      append every event as ndjson to this file\n\n"
			<< "capture starts immediately. the app shows what a dxgi desktop duplication capture sees,\n"
			<< "runs as a standard user and never requires elevation.\n";
	}

	std::filesystem::path findWebRoot()
	{
		const auto executableDir = kit::executableDirectory();

		const std::filesystem::path candidates[] = {
			executableDir / ".." / ".." / ".." / "frontend" / "dist",
			executableDir / ".." / ".." / "frontend" / "dist",
			std::filesystem::current_path() / ".." / "frontend" / "dist",
			std::filesystem::current_path() / "frontend" / "dist"
		};

		for (const auto& candidate : candidates)
		{
			if (std::filesystem::exists(candidate))
			{
				return std::filesystem::weakly_canonical(candidate);
			}
		}

		return {};
	}
}

int main(int argc, char** argv)
{
	kit::ExperimentConfig config{};
	config.backgroundImage = kit::defaultBackgroundImage;

	for (int index = 1; index < argc; index++)
	{
		const std::string argument = argv[index];

		if (argument == "--serve" || argument == "--experiment")
		{
			// capture is always active; the flag is accepted for compatibility
		}
		else if (argument == "--port" && index + 1 < argc)
		{
			config.port = std::atoi(argv[++index]);
		}
		else if (argument == "--host" && index + 1 < argc)
		{
			config.host = argv[++index];
		}
		else if (argument == "--webroot" && index + 1 < argc)
		{
			config.webRoot = argv[++index];
		}
		else if (argument == "--background" && index + 1 < argc)
		{
			const std::string value = argv[++index];
			config.backgroundImage = value == "none" ? std::filesystem::path{} : std::filesystem::path(value);
		}
		else if (argument == "--logfile" && index + 1 < argc)
		{
			config.logFile = argv[++index];
		}
		else if (argument == "--help" || argument == "-h")
		{
			printUsage();
			return 0;
		}
		else
		{
			std::cerr << "unknown option: " << argument << "\n\n";
			printUsage();
			return 1;
		}
	}

	if (config.webRoot.empty())
	{
		config.webRoot = findWebRoot();
	}

	std::cout << "MicrosoftEdgeSetup\n"
		<< "  standard user only - no elevation required\n"
		<< "  press ctrl+c to stop\n\n";

	kit::Experiment experiment;
	std::string error;
	if (!experiment.startServer(config, error))
	{
		std::cerr << "startup failed: " << error << "\n";
		return 1;
	}

	std::cout << "  dashboard: http://" << config.host << ":" << experiment.port() << "\n\n"
		<< "dashboard-url: http://" << config.host << ":" << experiment.port() << "\n" << std::flush;

	g_mainThreadId = GetCurrentThreadId();
	SetConsoleCtrlHandler(&consoleHandler, TRUE);

	MSG message{};
	while (GetMessageW(&message, nullptr, 0, 0) > 0)
	{
		TranslateMessage(&message);
		DispatchMessageW(&message);
	}

	experiment.stop();
	SetConsoleCtrlHandler(&consoleHandler, FALSE);
	return 0;
}
