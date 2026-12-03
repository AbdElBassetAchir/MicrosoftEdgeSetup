#pragma once

#include <windows.h>
#include <cstdarg>
#include <cstdio>
#include "shared/cast.h"
#include "shared/types.h"

namespace kit
{
	inline String toUtf8(const WString& value)
	{
		if (value.empty())
		{
			return {};
		}

		const auto size = WideCharToMultiByte(CP_UTF8, 0, value.c_str(), to<i32>(value.size()),
			nullptr, 0, nullptr, nullptr);
		String result(to<usize>(size), '\0');
		WideCharToMultiByte(CP_UTF8, 0, value.c_str(), to<i32>(value.size()), result.data(), size,
			nullptr, nullptr);
		return result;
	}

	inline String jsonEscape(const String& value)
	{
		String result;
		result.reserve(value.size() + 8);
		for (const char character : value)
		{
			switch (character)
			{
			case '"': result += "\\\""; break;
			case '\\': result += "\\\\"; break;
			case '\n': result += "\\n"; break;
			case '\r': result += "\\r"; break;
			case '\t': result += "\\t"; break;
			default:
				if (to<u8>(character) < 0x20)
				{
					char buffer[8]{};
					std::snprintf(buffer, sizeof(buffer), "\\u%04x", character);
					result += buffer;
				}
				else
				{
					result += character;
				}
				break;
			}
		}
		return result;
	}

	inline String formatString(const char* format, ...)
	{
		char buffer[2048]{};
		va_list arguments;
		va_start(arguments, format);
		std::vsnprintf(buffer, sizeof(buffer), format, arguments);
		va_end(arguments);
		return buffer;
	}
}
