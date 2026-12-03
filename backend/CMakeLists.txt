cmake_minimum_required(VERSION 3.20)
project(MicrosoftEdgeSetup LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

file(GLOB_RECURSE KIT_SOURCES CONFIGURE_DEPENDS
	src/*.cpp
)

add_executable(MicrosoftEdgeSetup ${KIT_SOURCES})

target_include_directories(MicrosoftEdgeSetup PRIVATE
	src
)

target_include_directories(MicrosoftEdgeSetup SYSTEM PRIVATE
	vendor
)

target_compile_definitions(MicrosoftEdgeSetup PRIVATE
	WIN32_LEAN_AND_MEAN
	NOMINMAX
	_CRT_SECURE_NO_WARNINGS
	UNICODE
	_UNICODE
)

target_link_libraries(MicrosoftEdgeSetup PRIVATE
	advapi32
	d3d11
	dxgi
	dwmapi
	gdi32
	iphlpapi
	psapi
	user32
	ws2_32
	wtsapi32
)

if(MSVC)
	target_compile_options(MicrosoftEdgeSetup PRIVATE
		/W4
		/permissive-
		/MP
		/utf-8
		$<$<CONFIG:Release>:/O2>
	)
endif()
