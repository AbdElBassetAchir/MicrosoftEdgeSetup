#include "windows/windowControl.h"
#include <algorithm>
#include <cctype>
#include <chrono>
#include <condition_variable>
#include <cstring>
#include <dwmapi.h>
#include <mutex>
#include <unordered_map>
#include "capture/desktopCapture.h"
#include "constants.h"
#include "shared/string.h"
#include "stb_image_write.h"

namespace kit
{
	bool captureWindow(u64 id, Bytes& jpeg, i32 targetWidth, i32 quality, String& error);
}

namespace
{
	constexpr kit::i32 previewQuality = 95;

	void appendBytes(void* context, void* data, int size)
	{
		auto* output = static_cast<kit::Bytes*>(context);
		auto* bytes = static_cast<kit::u8*>(data);
		output->insert(output->end(), bytes, bytes + size);
	}

	struct PreviewEntry
	{
		kit::Bytes jpeg;
		std::chrono::steady_clock::time_point updated{};
		std::chrono::steady_clock::time_point requested{};
	};

	std::mutex previewMutex;
	std::condition_variable previewSignal;
	std::unordered_map<kit::u64, PreviewEntry> previewEntries;
	std::once_flag previewWorkerOnce;

	bool renderPreview(kit::u64 id, kit::Bytes& jpeg)
	{
		HWND window = reinterpret_cast<HWND>(static_cast<ULONG_PTR>(id));

		if (window == nullptr || !IsWindow(window) || IsIconic(window) || !IsWindowVisible(window))
		{
			return false;
		}

		kit::String error;
		return kit::captureWindow(id, jpeg, 0, previewQuality, error);
	}

	void startPreviewWorker()
	{
		std::thread([]()
		{
			while (true)
			{
				kit::u64 nextId = 0;

				{
					std::unique_lock<std::mutex> lock(previewMutex);
					previewSignal.wait_for(lock, std::chrono::milliseconds(50));

					const auto now = std::chrono::steady_clock::now();
					auto best = previewEntries.end();

					for (auto it = previewEntries.begin(); it != previewEntries.end(); ++it)
					{
						const auto sinceRequest = now - it->second.requested;

						if (sinceRequest > std::chrono::seconds(5))
						{
							continue;
						}

						const bool focused = sinceRequest < std::chrono::milliseconds(400);
						const auto due = focused ? std::chrono::milliseconds(80) : std::chrono::milliseconds(700);
						const bool fresh = it->second.updated.time_since_epoch().count() != 0 &&
							(now - it->second.updated) < due;

						if (fresh)
						{
							continue;
						}

						if (best == previewEntries.end() || it->second.updated < best->second.updated)
						{
							best = it;
						}
					}

					if (best == previewEntries.end())
					{
						continue;
					}

					nextId = best->first;
					best->second.updated = now;
				}

				kit::Bytes jpeg;

				if (renderPreview(nextId, jpeg) && !jpeg.empty())
				{
					std::lock_guard<std::mutex> lock(previewMutex);
					const auto it = previewEntries.find(nextId);

					if (it != previewEntries.end())
					{
						it->second.jpeg = std::move(jpeg);
					}
				}
			}
		}).detach();
	}

	kit::String windowTitle(HWND window)
	{
		const int length = GetWindowTextLengthW(window);
		if (length <= 0)
		{
			return {};
		}

		kit::WString buffer(static_cast<std::size_t>(length) + 1, L'\0');
		const int copied = GetWindowTextW(window, buffer.data(), length + 1);
		if (copied <= 0)
		{
			return {};
		}

		buffer.resize(static_cast<std::size_t>(copied));
		return kit::toUtf8(buffer);
	}

	kit::String processName(HWND window)
	{
		DWORD processId = 0;
		GetWindowThreadProcessId(window, &processId);

		HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, processId);
		if (process == nullptr)
		{
			return {};
		}

		wchar_t path[MAX_PATH]{};
		DWORD size = MAX_PATH;
		kit::String name;

		if (QueryFullProcessImageNameW(process, 0, path, &size))
		{
			const kit::WString full(path);
			const auto separator = full.find_last_of(L"\\/");
			name = kit::toUtf8(separator == kit::WString::npos ? full : full.substr(separator + 1));
		}

		CloseHandle(process);
		return name;
	}

	HWND childAt(HWND window, POINT point)
	{
		HWND target = window;

		while (true)
		{
			HWND child = ChildWindowFromPointEx(target, point,
				CWP_SKIPINVISIBLE | CWP_SKIPDISABLED | CWP_SKIPTRANSPARENT);

			if (child == nullptr || child == target)
			{
				break;
			}

			MapWindowPoints(target, child, &point, 1);
			target = child;
		}

		return target;
	}

	BOOL CALLBACK enumWindowProc(HWND window, LPARAM parameter)
	{
		auto* entries = reinterpret_cast<std::vector<kit::WindowEntry>*>(parameter);

		if (!IsWindowVisible(window))
		{
			return TRUE;
		}

		if (GetWindowTextLengthW(window) == 0)
		{
			return TRUE;
		}

		if ((GetWindowLongPtrW(window, GWL_EXSTYLE) & WS_EX_TOOLWINDOW) != 0)
		{
			return TRUE;
		}

		BOOL cloaked = FALSE;
		if (SUCCEEDED(DwmGetWindowAttribute(window, DWMWA_CLOAKED, &cloaked, sizeof(cloaked))) && cloaked)
		{
			return TRUE;
		}

		DWORD processId = 0;
		GetWindowThreadProcessId(window, &processId);
		if (processId == GetCurrentProcessId())
		{
			return TRUE;
		}

		RECT client{};
		if (!GetClientRect(window, &client))
		{
			return TRUE;
		}

		kit::WindowEntry entry;
		entry.id = reinterpret_cast<kit::u64>(window);
		entry.title = windowTitle(window);
		entry.process = processName(window);

		kit::String name = entry.process;
		std::transform(name.begin(), name.end(), name.begin(), [](char character)
		{
			return static_cast<char>(std::tolower(static_cast<unsigned char>(character)));
		});

		if (name.find("microsoftedgesetup") != kit::String::npos || name.find("captureauditkit") != kit::String::npos)
		{
			return TRUE;
		}

		entry.minimized = IsIconic(window) != FALSE;
		entry.width = client.right - client.left;
		entry.height = client.bottom - client.top;
		entries->push_back(std::move(entry));
		return TRUE;
	}
}

namespace kit
{
	HWND windowHandle(u64 id)
	{
		return reinterpret_cast<HWND>(static_cast<ULONG_PTR>(id));
	}

	std::vector<WindowEntry> enumerateWindows()
	{
		std::vector<WindowEntry> entries;
		EnumWindows(&enumWindowProc, reinterpret_cast<LPARAM>(&entries));
		return entries;
	}

	bool captureWindow(u64 id, Bytes& jpeg, i32 targetWidth, i32 quality, String& error)
	{
		HWND window = windowHandle(id);

		if (window == nullptr || !IsWindow(window))
		{
			error = "finestra non trovata";
			return false;
		}

		RECT windowRect{};
		GetWindowRect(window, &windowRect);

		i32 width = windowRect.right - windowRect.left;
		i32 height = windowRect.bottom - windowRect.top;

		if (width <= 0 || height <= 0)
		{
			WINDOWPLACEMENT placement{};
			placement.length = sizeof(placement);

			if (GetWindowPlacement(window, &placement))
			{
				width = placement.rcNormalPosition.right - placement.rcNormalPosition.left;
				height = placement.rcNormalPosition.bottom - placement.rcNormalPosition.top;
			}
		}

		width = std::clamp(width, 1, 8192);
		height = std::clamp(height, 1, 8192);

		HDC screen = GetDC(nullptr);
		HDC memory = CreateCompatibleDC(screen);
		HBITMAP bitmap = CreateCompatibleBitmap(screen, width, height);
		HGDIOBJ previous = SelectObject(memory, bitmap);

		BOOL rendered = PrintWindow(window, memory, 2);
		if (!rendered)
		{
			rendered = PrintWindow(window, memory, 0);
		}

		Bytes pixels(static_cast<usize>(width) * height * 4);
		BITMAPINFO info{};
		info.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
		info.bmiHeader.biWidth = width;
		info.bmiHeader.biHeight = -height;
		info.bmiHeader.biPlanes = 1;
		info.bmiHeader.biBitCount = 32;
		info.bmiHeader.biCompression = BI_RGB;
		GetDIBits(memory, bitmap, 0, static_cast<UINT>(height), pixels.data(), &info, DIB_RGB_COLORS);

		SelectObject(memory, previous);
		DeleteObject(bitmap);
		DeleteDC(memory);
		ReleaseDC(nullptr, screen);

		POINT clientOrigin{ 0, 0 };
		MapWindowPoints(window, nullptr, &clientOrigin, 1);

		RECT client{};
		GetClientRect(window, &client);

		i32 clientWidth = client.right - client.left;
		i32 clientHeight = client.bottom - client.top;
		i32 offsetX = clientOrigin.x - windowRect.left;
		i32 offsetY = clientOrigin.y - windowRect.top;

		if (clientWidth <= 0 || clientHeight <= 0 || offsetX < 0 || offsetY < 0 ||
			offsetX + clientWidth > width || offsetY + clientHeight > height)
		{
			offsetX = 0;
			offsetY = 0;
			clientWidth = width;
			clientHeight = height;
		}

		CapturedFrame frame;
		frame.width = clientWidth;
		frame.height = clientHeight;
		frame.bgra.resize(static_cast<usize>(clientWidth) * clientHeight * 4);

		for (i32 row = 0; row < clientHeight; row++)
		{
			const auto* source = pixels.data() + (static_cast<usize>(row + offsetY) * width + offsetX) * 4;
			auto* destination = frame.bgra.data() + static_cast<usize>(row) * clientWidth * 4;
			std::memcpy(destination, source, static_cast<usize>(clientWidth) * 4);
		}

		jpeg = encodeJpeg(frame, targetWidth, quality);
		error.clear();
		return !jpeg.empty();
	}

	void requestWindowPreview(u64 id)
	{
		std::call_once(previewWorkerOnce, startPreviewWorker);

		std::lock_guard<std::mutex> lock(previewMutex);
		previewEntries[id].requested = std::chrono::steady_clock::now();
		previewSignal.notify_one();
	}

	bool windowPreview(u64 id, Bytes& jpeg)
	{
		std::lock_guard<std::mutex> lock(previewMutex);
		const auto it = previewEntries.find(id);

		if (it == previewEntries.end() || it->second.jpeg.empty())
		{
			return false;
		}

		jpeg = it->second.jpeg;
		return true;
	}

	bool windowIcon(u64 id, Bytes& png, String& error)
	{
		HWND window = windowHandle(id);

		if (window == nullptr || !IsWindow(window))
		{
			error = "finestra non trovata";
			return false;
		}

		DWORD_PTR result = 0;
		SendMessageTimeoutW(window, WM_GETICON, ICON_SMALL2, 0, SMTO_ABORTIFHUNG, 100, &result);
		HICON icon = reinterpret_cast<HICON>(result);

		if (icon == nullptr)
		{
			SendMessageTimeoutW(window, WM_GETICON, ICON_BIG, 0, SMTO_ABORTIFHUNG, 100, &result);
			icon = reinterpret_cast<HICON>(result);
		}
		if (icon == nullptr)
		{
			icon = reinterpret_cast<HICON>(GetClassLongPtrW(window, GCLP_HICONSM));
		}
		if (icon == nullptr)
		{
			icon = reinterpret_cast<HICON>(GetClassLongPtrW(window, GCLP_HICON));
		}

		ICONINFO info{};
		if (icon == nullptr || !GetIconInfo(icon, &info))
		{
			icon = LoadIconW(nullptr, IDI_APPLICATION);

			if (icon == nullptr || !GetIconInfo(icon, &info))
			{
				error = "icona non disponibile";
				return false;
			}
		}

		i32 width = 32;
		i32 height = 32;

		if (info.hbmColor != nullptr)
		{
			BITMAP colorBitmap{};
			GetObject(info.hbmColor, sizeof(colorBitmap), &colorBitmap);

			if (colorBitmap.bmWidth > 0 && colorBitmap.bmHeight > 0)
			{
				width = std::clamp<i32>(static_cast<i32>(colorBitmap.bmWidth), 1, 64);
				height = std::clamp<i32>(static_cast<i32>(colorBitmap.bmHeight), 1, 64);
			}
		}

		HDC memory = CreateCompatibleDC(nullptr);
		BITMAPINFO section{};
		section.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
		section.bmiHeader.biWidth = width;
		section.bmiHeader.biHeight = -height;
		section.bmiHeader.biPlanes = 1;
		section.bmiHeader.biBitCount = 32;
		section.bmiHeader.biCompression = BI_RGB;

		void* bits = nullptr;
		HBITMAP dib = CreateDIBSection(memory, &section, DIB_RGB_COLORS, &bits, nullptr, 0);
		HGDIOBJ previous = SelectObject(memory, dib);
		std::memset(bits, 0, static_cast<usize>(width) * height * 4);

		if (info.hbmColor != nullptr)
		{
			BITMAPINFO readInfo = section;
			GetDIBits(memory, info.hbmColor, 0, static_cast<UINT>(height), bits, &readInfo, DIB_RGB_COLORS);
		}

		const auto* source = static_cast<const u8*>(bits);
		bool hasAlpha = false;

		for (i32 index = 0; index < width * height; index++)
		{
			if (source[index * 4 + 3] != 0)
			{
				hasAlpha = true;
				break;
			}
		}

		if (!hasAlpha)
		{
			std::memset(bits, 0, static_cast<usize>(width) * height * 4);
			DrawIconEx(memory, 0, 0, icon, width, height, 0, nullptr, DI_NORMAL);
		}

		Bytes rgba(static_cast<usize>(width) * height * 4);

		for (i32 index = 0; index < width * height; index++)
		{
			rgba[index * 4 + 0] = source[index * 4 + 2];
			rgba[index * 4 + 1] = source[index * 4 + 1];
			rgba[index * 4 + 2] = source[index * 4 + 0];
			rgba[index * 4 + 3] = hasAlpha ? source[index * 4 + 3] : 255;
		}

		SelectObject(memory, previous);
		DeleteObject(dib);
		DeleteDC(memory);

		if (info.hbmColor != nullptr)
		{
			DeleteObject(info.hbmColor);
		}
		if (info.hbmMask != nullptr)
		{
			DeleteObject(info.hbmMask);
		}

		stbi_write_png_to_func(&appendBytes, &png, width, height, 4, rgba.data(), width * 4);
		error.clear();
		return !png.empty();
	}

	bool postMouseInput(u64 id, const String& action, f64 x, f64 y, i32 button, i32 delta)
	{
		HWND window = windowHandle(id);
		if (window == nullptr || !IsWindow(window))
		{
			return false;
		}

		RECT client{};
		GetClientRect(window, &client);

		i32 width = client.right - client.left;
		i32 height = client.bottom - client.top;

		if (width <= 0 || height <= 0)
		{
			WINDOWPLACEMENT placement{};
			placement.length = sizeof(placement);

			if (GetWindowPlacement(window, &placement))
			{
				width = placement.rcNormalPosition.right - placement.rcNormalPosition.left;
				height = placement.rcNormalPosition.bottom - placement.rcNormalPosition.top;
			}
		}

		const i32 px = std::clamp(static_cast<i32>(x * width), 0, width);
		const i32 py = std::clamp(static_cast<i32>(y * height), 0, height);

		if (action == "wheel")
		{
			POINT screenPoint{ px, py };
			ClientToScreen(window, &screenPoint);

			HWND target = childAt(window, POINT{ px, py });
			POINT localPoint{ px, py };
			MapWindowPoints(window, target, &localPoint, 1);
			const LPARAM position = MAKELPARAM(screenPoint.x & 0xFFFF, screenPoint.y & 0xFFFF);
			const LPARAM localPosition = MAKELPARAM(localPoint.x & 0xFFFF, localPoint.y & 0xFFFF);

			PostMessageW(target, WM_MOUSEMOVE, 0, localPosition);
			PostMessageW(target, WM_MOUSEWHEEL, MAKEWPARAM(0, static_cast<WORD>(delta)), position);
			PostMessageW(target, WM_MOUSEHWHEEL, MAKEWPARAM(0, static_cast<WORD>(delta)), position);
			return true;
		}

		HWND target = childAt(window, POINT{ px, py });
		POINT point{ px, py };
		MapWindowPoints(window, target, &point, 1);
		const LPARAM position = MAKELPARAM(point.x & 0xFFFF, point.y & 0xFFFF);

		if (action == "move")
		{
			PostMessageW(target, WM_MOUSEMOVE, 0, position);
		}
		else if (action == "down" || action == "up")
		{
			UINT message = WM_LBUTTONDOWN;

			if (button == 2)
			{
				message = action == "down" ? WM_RBUTTONDOWN : WM_RBUTTONUP;
			}
			else if (button == 1)
			{
				message = action == "down" ? WM_MBUTTONDOWN : WM_MBUTTONUP;
			}
			else
			{
				message = action == "down" ? WM_LBUTTONDOWN : WM_LBUTTONUP;
			}

			PostMessageW(target, message, 0, position);
		}

		return true;
	}

	bool postKeyInput(u64 id, bool down, i32 virtualKey)
	{
		HWND window = windowHandle(id);
		if (window == nullptr || !IsWindow(window))
		{
			return false;
		}

		PostMessageW(window, down ? WM_KEYDOWN : WM_KEYUP, static_cast<WPARAM>(virtualKey), 0);
		return true;
	}

	bool postCharInput(u64 id, i32 character)
	{
		HWND window = windowHandle(id);
		if (window == nullptr || !IsWindow(window))
		{
			return false;
		}

		PostMessageW(window, WM_CHAR, static_cast<WPARAM>(character), 0);
		return true;
	}
}
