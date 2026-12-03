#pragma once

#include <windows.h>
#include "shared/types.h"

namespace kit
{
	template <typename To, typename From>
	constexpr To to(From value)
	{
		return static_cast<To>(value);
	}

	template <typename To, typename From>
	constexpr To pointerCast(From value)
	{
		return reinterpret_cast<To>(value);
	}

	inline void* toVoidPtr(const void* pointer)
	{
		return const_cast<void*>(pointer);
	}

	template <typename Fn>
	Fn loadProc(HMODULE module, const char* name)
	{
		return pointerCast<Fn>(GetProcAddress(module, name));
	}

	template <typename Struct>
	Struct* toStruct(LPARAM parameter)
	{
		return pointerCast<Struct*>(parameter);
	}
}
