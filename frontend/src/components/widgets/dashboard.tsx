import { useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { apiUrl } from '../../utils/backend';

interface WindowEntry
{
	id: number;
	title: string;
	process: string;
	minimized: boolean;
	width: number;
	height: number;
}

const namedKeys: Record<string, number> =
{
	Backspace: 0x08,
	Tab: 0x09,
	Enter: 0x0D,
	Shift: 0x10,
	Control: 0x11,
	Alt: 0x12,
	Escape: 0x1B,
	' ': 0x20,
	PageUp: 0x21,
	PageDown: 0x22,
	End: 0x23,
	Home: 0x24,
	ArrowLeft: 0x25,
	ArrowUp: 0x26,
	ArrowRight: 0x27,
	ArrowDown: 0x28,
	Insert: 0x2D,
	Delete: 0x2E,
	Meta: 0x5B
};

function virtualKey(event: KeyboardEvent): number
{
	const code = event.code;

	if (/^Key[A-Z]$/.test(code))
	{
		return code.charCodeAt(3);
	}

	if (/^Digit[0-9]$/.test(code))
	{
		return code.charCodeAt(5);
	}

	if (/^Numpad[0-9]$/.test(code))
	{
		return 0x60 + Number(code[6]);
	}

	if (/^F([1-9]|1[0-2])$/.test(code))
	{
		return 0x70 + Number(code.slice(1)) - 1;
	}

	return namedKeys[event.key] ?? 0;
}

export function DashboardPage()
{
	const [windows, setWindows] = useState<WindowEntry[]>([]);
	const [selected, setSelected] = useState<WindowEntry | null>(null);
	const [version, setVersion] = useState(0);
	const [shown, setShown] = useState(0);
	const imageRef = useRef<HTMLImageElement>(null);

	const previewUrl = (id: number, entryVersion: number): string =>
		apiUrl(`/window/frame.jpg?id=${id}&v=${entryVersion}`);

	useEffect(() =>
	{
		if (selected)
		{
			return;
		}

		void fetch(apiUrl('/windows')).then((response) => response.json()).then(setWindows).catch(() => {});
	}, [selected]);

	useEffect(() =>
	{
		setShown(0);
		const delay = selected ? 80 : 400;
		const timer = window.setInterval(() => setVersion((value) => value + 1), delay);
		return () => window.clearInterval(timer);
	}, [selected]);

	if (!selected)
	{
		return (
			<section className="ca-page" data-tauri-drag-region>
				<div className="ca-topbar" data-tauri-drag-region />
				<ul className="ca-tile-grid">
					{windows.map((entry) => (
						<li className="ca-tile" key={entry.id}>
							<button type="button" className="ca-tile-button" onClick={() => setSelected(entry)}>
								<img
									className="ca-tile-image"
									src={previewUrl(entry.id, version)}
									alt=""
									draggable={false}
									onLoad={(event) =>
									{
										event.currentTarget.style.visibility = 'visible';
									}}
									onError={(event) =>
									{
										event.currentTarget.style.visibility = 'hidden';
									}}
								/>
								<span className="ca-tile-caption">
									<img
										className="ca-tile-icon"
										src={apiUrl(`/window/icon.png?id=${entry.id}`)}
										alt=""
										draggable={false}
									/>
									<span className="ca-tile-name">{entry.process}</span>
								</span>
							</button>
						</li>
					))}
				</ul>
			</section>
		);
	}

	const send = (params: Record<string, string>): void =>
	{
		const query = new URLSearchParams({ id: String(selected.id), ...params }).toString();
		void fetch(apiUrl(`/window/input?${query}`), { method: 'POST' }).catch(() => {});
	};

	const point = (event: { clientX: number; clientY: number }): { x: number; y: number } | null =>
	{
		const image = imageRef.current;

		if (!image)
		{
			return null;
		}

		const rect = image.getBoundingClientRect();

		if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom)
		{
			return null;
		}

		return {
			x: (event.clientX - rect.left) / rect.width,
			y: (event.clientY - rect.top) / rect.height
		};
	};

	return (
		<section className="ca-page" data-tauri-drag-region>
			<div className="ca-topbar" data-tauri-drag-region />
			<button type="button" className="ca-window-back" onClick={() => setSelected(null)}>
				<ArrowLeft size={16} strokeWidth={2} />
			</button>
			<div
				className="ca-window-view"
				tabIndex={0}
				onMouseMove={(event) =>
				{
					const mapped = point(event);

					if (mapped)
					{
						send({ kind: 'mouse', action: 'move', x: mapped.x.toFixed(4), y: mapped.y.toFixed(4) });
					}
				}}
				onMouseDown={(event) =>
				{
					event.currentTarget.focus();
					const mapped = point(event);

					if (mapped)
					{
						send({ kind: 'mouse', action: 'down', button: String(event.button), x: mapped.x.toFixed(4), y: mapped.y.toFixed(4) });
					}
				}}
				onMouseUp={(event) =>
				{
					const mapped = point(event);

					if (mapped)
					{
						send({ kind: 'mouse', action: 'up', button: String(event.button), x: mapped.x.toFixed(4), y: mapped.y.toFixed(4) });
					}
				}}
				onWheel={(event) =>
				{
					const mapped = point(event);

					if (mapped)
					{
						send({ kind: 'mouse', action: 'wheel', delta: String(-event.deltaY), x: mapped.x.toFixed(4), y: mapped.y.toFixed(4) });
					}
				}}
				onKeyDown={(event) =>
				{
					if (event.key.length === 1)
					{
						send({ kind: 'char', value: String(event.key.codePointAt(0) ?? 0) });
					}

					const key = virtualKey(event.nativeEvent);

					if (key > 0)
					{
						send({ kind: 'key', action: 'down', vk: String(key) });
						event.preventDefault();
					}
				}}
				onKeyUp={(event) =>
				{
					const key = virtualKey(event.nativeEvent);

					if (key > 0)
					{
						send({ kind: 'key', action: 'up', vk: String(key) });
						event.preventDefault();
					}
				}}
			>
				{shown > 0 && (
					<img
						ref={imageRef}
						className="ca-window-frame"
						src={previewUrl(selected.id, shown)}
						alt=""
						draggable={false}
					/>
				)}
				<img
					className="ca-window-frame ca-window-frame-pending"
					src={previewUrl(selected.id, version)}
					alt=""
					draggable={false}
					onLoad={() =>
					{
						setShown(version);
					}}
				/>
			</div>
		</section>
	);
}
