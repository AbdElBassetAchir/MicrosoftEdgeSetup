#include "capture/desktopCapture.h"
#include <algorithm>
#include <cstring>
#include "shared/cast.h"
#include "stb_image_write.h"

using Microsoft::WRL::ComPtr;

namespace
{
	void appendToVector(void* context, void* data, int size)
	{
		auto* output = static_cast<kit::Bytes*>(context);
		auto* bytes = static_cast<kit::u8*>(data);
		output->insert(output->end(), bytes, bytes + size);
	}
}

namespace kit
{
	bool DesktopCapture::init(std::string& error)
	{
		if (initDxgi(error))
		{
			m_mode = CaptureMode::Dxgi;
			return true;
		}

		m_fallbackReason = error;
		if (initGdi(error))
		{
			m_mode = CaptureMode::Gdi;
			error.clear();
			return true;
		}

		error = "no capture backend available: dxgi (" + m_fallbackReason + ") / gdi (" + error + ")";
		return false;
	}

	void DesktopCapture::shutdown()
	{
		m_staging.Reset();
		m_duplication.Reset();
		m_context.Reset();
		m_device.Reset();

		if (m_memoryDc != nullptr)
		{
			DeleteDC(m_memoryDc);
			m_memoryDc = nullptr;
		}
		if (m_bitmap != nullptr)
		{
			DeleteObject(m_bitmap);
			m_bitmap = nullptr;
		}
		if (m_screenDc != nullptr)
		{
			ReleaseDC(nullptr, m_screenDc);
			m_screenDc = nullptr;
		}
	}

	bool DesktopCapture::grab(CapturedFrame& frame, std::string& error, int timeoutMs)
	{
		if (m_mode == CaptureMode::Dxgi)
		{
			return grabDxgi(frame, error, timeoutMs);
		}
		return grabGdi(frame, error);
	}

	CaptureMode DesktopCapture::mode() const
	{
		return m_mode;
	}

	const char* DesktopCapture::modeName() const
	{
		return m_mode == CaptureMode::Dxgi ? "dxgi" : "gdi";
	}

	const std::string& DesktopCapture::fallbackReason() const
	{
		return m_fallbackReason;
	}

	bool DesktopCapture::initDxgi(std::string& error)
	{
		ComPtr<IDXGIFactory1> factory;
		if (FAILED(CreateDXGIFactory1(IID_PPV_ARGS(&factory))))
		{
			error = "failed to create dxgi factory";
			return false;
		}

		ComPtr<IDXGIAdapter1> adapter;
		if (FAILED(factory->EnumAdapters1(0, &adapter)))
		{
			error = "no dxgi adapter available";
			return false;
		}

		ComPtr<IDXGIOutput> output;
		if (FAILED(adapter->EnumOutputs(0, &output)))
		{
			error = "no dxgi output available";
			return false;
		}

		DXGI_OUTPUT_DESC outputDescription{};
		if (FAILED(output->GetDesc(&outputDescription)))
		{
			error = "failed to query output description";
			return false;
		}
		m_originX = outputDescription.DesktopCoordinates.left;
		m_originY = outputDescription.DesktopCoordinates.top;

		ComPtr<IDXGIOutput1> output1;
		if (FAILED(output.As(&output1)))
		{
			error = "dxgi output duplication is not supported";
			return false;
		}

		D3D_FEATURE_LEVEL featureLevel{};
		if (FAILED(D3D11CreateDevice(adapter.Get(), D3D_DRIVER_TYPE_UNKNOWN, nullptr, 0, nullptr, 0,
			D3D11_SDK_VERSION, &m_device, &featureLevel, &m_context)))
		{
			error = "failed to create d3d11 device";
			return false;
		}

		if (FAILED(output1->DuplicateOutput(m_device.Get(), &m_duplication)))
		{
			error = "desktop duplication unavailable - another capture session may be active";
			return false;
		}

		return true;
	}

	bool DesktopCapture::initGdi(std::string& error)
	{
		m_staging.Reset();
		m_duplication.Reset();
		m_context.Reset();
		m_device.Reset();

		m_screenDc = GetDC(nullptr);
		if (m_screenDc == nullptr)
		{
			error = "GetDC failed";
			return false;
		}

		m_gdiWidth = GetSystemMetrics(SM_CXSCREEN);
		m_gdiHeight = GetSystemMetrics(SM_CYSCREEN);
		if (m_gdiWidth <= 0 || m_gdiHeight <= 0)
		{
			error = "no primary display metrics";
			return false;
		}

		m_memoryDc = CreateCompatibleDC(m_screenDc);
		if (m_memoryDc == nullptr)
		{
			error = "CreateCompatibleDC failed";
			return false;
		}

		m_bitmap = CreateCompatibleBitmap(m_screenDc, m_gdiWidth, m_gdiHeight);
		if (m_bitmap == nullptr)
		{
			error = "CreateCompatibleBitmap failed";
			return false;
		}

		SelectObject(m_memoryDc, m_bitmap);
		return true;
	}

	bool DesktopCapture::grabDxgi(CapturedFrame& frame, std::string& error, int timeoutMs)
	{
		if (m_duplication == nullptr)
		{
			error = "duplication not initialized";
			return false;
		}

		DXGI_OUTDUPL_FRAME_INFO frameInfo{};
		ComPtr<IDXGIResource> resource;
		const auto result = m_duplication->AcquireNextFrame(static_cast<UINT>(timeoutMs), &frameInfo, &resource);
		if (result == DXGI_ERROR_WAIT_TIMEOUT)
		{
			return false;
		}
		if (result == DXGI_ERROR_ACCESS_LOST)
		{
			error = "duplication access lost";
			return false;
		}
		if (FAILED(result))
		{
			error = "failed to acquire frame";
			return false;
		}

		ComPtr<ID3D11Texture2D> texture;
		if (FAILED(resource.As(&texture)))
		{
			m_duplication->ReleaseFrame();
			error = "acquired frame is not a texture";
			return false;
		}

		D3D11_TEXTURE2D_DESC description{};
		texture->GetDesc(&description);

		if (description.Format != DXGI_FORMAT_B8G8R8A8_UNORM)
		{
			m_duplication->ReleaseFrame();
			error = "unsupported frame format";
			return false;
		}

		if (m_staging == nullptr || m_stagingWidth != description.Width || m_stagingHeight != description.Height)
		{
			if (!createStaging(description, error))
			{
				m_duplication->ReleaseFrame();
				return false;
			}
		}

		m_context->CopyResource(m_staging.Get(), texture.Get());

		D3D11_MAPPED_SUBRESOURCE mapped{};
		if (FAILED(m_context->Map(m_staging.Get(), 0, D3D11_MAP_READ, 0, &mapped)))
		{
			m_duplication->ReleaseFrame();
			error = "failed to map staging texture";
			return false;
		}

		frame.width = static_cast<int>(description.Width);
		frame.height = static_cast<int>(description.Height);
		frame.originX = m_originX;
		frame.originY = m_originY;
		frame.bgra.resize(static_cast<usize>(frame.width) * frame.height * 4);

		for (int row = 0; row < frame.height; row++)
		{
			const auto* source = static_cast<const u8*>(mapped.pData) +
				static_cast<usize>(row) * mapped.RowPitch;
			auto* destination = frame.bgra.data() + static_cast<usize>(row) * frame.width * 4;
			std::memcpy(destination, source, static_cast<usize>(frame.width) * 4);
		}

		m_context->Unmap(m_staging.Get(), 0);
		m_duplication->ReleaseFrame();
		error.clear();
		return true;
	}

	bool DesktopCapture::grabGdi(CapturedFrame& frame, std::string& error)
	{
		if (m_memoryDc == nullptr)
		{
			error = "gdi capture not initialized";
			return false;
		}

		if (BitBlt(m_memoryDc, 0, 0, m_gdiWidth, m_gdiHeight, m_screenDc, 0, 0, SRCCOPY | CAPTUREBLT) == FALSE)
		{
			error = "BitBlt failed";
			return false;
		}

		BITMAPINFO bitmapInfo{};
		bitmapInfo.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
		bitmapInfo.bmiHeader.biWidth = m_gdiWidth;
		bitmapInfo.bmiHeader.biHeight = -m_gdiHeight;
		bitmapInfo.bmiHeader.biPlanes = 1;
		bitmapInfo.bmiHeader.biBitCount = 32;
		bitmapInfo.bmiHeader.biCompression = BI_RGB;

		frame.width = m_gdiWidth;
		frame.height = m_gdiHeight;
		frame.originX = 0;
		frame.originY = 0;
		frame.bgra.resize(static_cast<usize>(m_gdiWidth) * m_gdiHeight * 4);

		if (GetDIBits(m_memoryDc, m_bitmap, 0, static_cast<UINT>(m_gdiHeight), frame.bgra.data(), &bitmapInfo,
			DIB_RGB_COLORS) == 0)
		{
			error = "GetDIBits failed";
			return false;
		}

		error.clear();
		return true;
	}

	bool DesktopCapture::createStaging(const D3D11_TEXTURE2D_DESC& description, std::string& error)
	{
		D3D11_TEXTURE2D_DESC stagingDescription = description;
		stagingDescription.Usage = D3D11_USAGE_STAGING;
		stagingDescription.BindFlags = 0;
		stagingDescription.CPUAccessFlags = D3D11_CPU_ACCESS_READ;
		stagingDescription.MiscFlags = 0;
		stagingDescription.ArraySize = 1;
		stagingDescription.MipLevels = 1;

		m_staging.Reset();
		if (FAILED(m_device->CreateTexture2D(&stagingDescription, nullptr, &m_staging)))
		{
			error = "failed to create staging texture";
			return false;
		}

		m_stagingWidth = description.Width;
		m_stagingHeight = description.Height;
		return true;
	}

	Bytes encodeJpeg(const CapturedFrame& frame, int targetWidth, int quality)
	{
		Bytes jpeg;
		if (frame.width <= 0 || frame.height <= 0)
		{
			return jpeg;
		}

		i32 outputWidth = frame.width;
		i32 outputHeight = frame.height;

		if (targetWidth > 0 && frame.width > targetWidth)
		{
			const f64 scale = to<f64>(targetWidth) / to<f64>(frame.width);
			outputWidth = targetWidth;
			outputHeight = static_cast<i32>(to<f64>(frame.height) * scale);
		}

		Bytes rgb(static_cast<usize>(outputWidth) * outputHeight * 3);
		const f64 xRatio = to<f64>(frame.width - 1) / to<f64>(outputWidth);
		const f64 yRatio = to<f64>(frame.height - 1) / to<f64>(outputHeight);

		for (i32 y = 0; y < outputHeight; y++)
		{
			const f64 sourceY = to<f64>(y) * yRatio;
			const i32 y0 = static_cast<i32>(sourceY);
			const i32 y1 = std::min(y0 + 1, frame.height - 1);
			const f64 yLerp = sourceY - to<f64>(y0);

			for (i32 x = 0; x < outputWidth; x++)
			{
				const f64 sourceX = to<f64>(x) * xRatio;
				const i32 x0 = static_cast<i32>(sourceX);
				const i32 x1 = std::min(x0 + 1, frame.width - 1);
				const f64 xLerp = sourceX - to<f64>(x0);

				const auto* topLeft = frame.bgra.data() + (static_cast<usize>(y0) * frame.width + x0) * 4;
				const auto* topRight = frame.bgra.data() + (static_cast<usize>(y0) * frame.width + x1) * 4;
				const auto* bottomLeft = frame.bgra.data() + (static_cast<usize>(y1) * frame.width + x0) * 4;
				const auto* bottomRight = frame.bgra.data() + (static_cast<usize>(y1) * frame.width + x1) * 4;

				auto* destination = rgb.data() + (static_cast<usize>(y) * outputWidth + x) * 3;

				for (i32 channel = 0; channel < 3; channel++)
				{
					const f64 top = topLeft[channel] * (1.0 - xLerp) + topRight[channel] * xLerp;
					const f64 bottom = bottomLeft[channel] * (1.0 - xLerp) + bottomRight[channel] * xLerp;
					destination[2 - channel] = static_cast<u8>(top * (1.0 - yLerp) + bottom * yLerp + 0.5);
				}
			}
		}

		stbi_write_jpg_to_func(&appendToVector, &jpeg, outputWidth, outputHeight, 3, rgb.data(), quality);
		return jpeg;
	}
}
