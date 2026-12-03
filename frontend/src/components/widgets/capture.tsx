import { useEffect, useState } from 'react';
import { apiUrl } from '../../utils/backend';

interface CapturePanelProps
{
	frame?: number;
}

export function CapturePanel({ frame }: CapturePanelProps)
{
	const [shown, setShown] = useState(0);
	const [loading, setLoading] = useState(0);

	useEffect(() =>
	{
		if (frame !== undefined && frame > 0)
		{
			setLoading(frame);
		}
	}, [frame]);

	const frameUrl = (version: number): string => `${apiUrl('/frame.jpg')}?v=${version}`;

	return (
		<div className="ca-preview" data-tauri-drag-region>
			{shown > 0 && (
				<img
					className="ca-frame ca-frame-shown"
					data-tauri-drag-region
					src={frameUrl(shown)}
					alt="desktop duplication capture"
					draggable={false}
				/>
			)}
			{loading > 0 && (
				<img
					className="ca-frame ca-frame-loading"
					src={frameUrl(loading)}
					alt=""
					draggable={false}
					onLoad={() => setShown(loading)}
				/>
			)}
		</div>
	);
}
