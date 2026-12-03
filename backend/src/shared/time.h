#pragma once

#include <chrono>
#include "shared/types.h"

namespace kit
{
	inline f64 timestampSeconds()
	{
		const auto now = std::chrono::system_clock::now().time_since_epoch();
		return std::chrono::duration<f64>(now).count();
	}
}
