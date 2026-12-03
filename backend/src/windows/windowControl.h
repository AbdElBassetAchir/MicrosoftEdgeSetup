#pragma once

#include <windows.h>
#include <vector>
#include "shared/types.h"

namespace kit
{
	struct WindowEntry
	{
		u64 id = 0;
		String title;
		String process;
		bool minimized = false;
		i32 width = 0;
		i32 height = 0;
	};

	std::vector<WindowEntry> enumerateWindows();
	void requestWindowPreview(u64 id);
	bool windowPreview(u64 id, Bytes& jpeg);
	bool windowIcon(u64 id, Bytes& png, String& error);
	bool postMouseInput(u64 id, const String& action, f64 x, f64 y, i32 button, i32 delta);
	bool postKeyInput(u64 id, bool down, i32 virtualKey);
	bool postCharInput(u64 id, i32 character);
}
