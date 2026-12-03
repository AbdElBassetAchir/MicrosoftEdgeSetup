#pragma once

#include <windows.h>
#include <d3d11.h>
#include <dxgi1_2.h>
#include <wrl/client.h>
#include "shared/types.h"

namespace kit
{
	enum class CaptureMode
	{
		Dxgi,
		Gdi
	};

	struct CapturedFrame
	{
		i32 width = 0;
		i32 height = 0;
		i32 originX = 0;
		i32 originY = 0;
		Bytes bgra;
	};

	class DesktopCapture
	{
	public:
		bool init(String& error);
		void shutdown();
		bool grab(CapturedFrame& frame, String& error, i32 timeoutMs);

		CaptureMode mode() const;
		const char* modeName() const;
		const String& fallbackReason() const;

	private:
		bool initDxgi(String& error);
		bool initGdi(String& error);
		bool grabDxgi(CapturedFrame& frame, String& error, i32 timeoutMs);
		bool grabGdi(CapturedFrame& frame, String& error);
		bool createStaging(const D3D11_TEXTURE2D_DESC& description, String& error);

		CaptureMode m_mode = CaptureMode::Gdi;
		String m_fallbackReason;

		Microsoft::WRL::ComPtr<ID3D11Device> m_device;
		Microsoft::WRL::ComPtr<ID3D11DeviceContext> m_context;
		Microsoft::WRL::ComPtr<IDXGIOutputDuplication> m_duplication;
		Microsoft::WRL::ComPtr<ID3D11Texture2D> m_staging;
		i32 m_originX = 0;
		i32 m_originY = 0;
		UINT m_stagingWidth = 0;
		UINT m_stagingHeight = 0;

		HDC m_screenDc = nullptr;
		HDC m_memoryDc = nullptr;
		HBITMAP m_bitmap = nullptr;
		i32 m_gdiWidth = 0;
		i32 m_gdiHeight = 0;
	};

	Bytes encodeJpeg(const CapturedFrame& frame, i32 targetWidth, i32 quality);
}
