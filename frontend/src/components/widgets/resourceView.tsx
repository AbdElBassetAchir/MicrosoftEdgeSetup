import { useEffect, useMemo, useState } from 'react';
import {
	Check,
	Code,
	Copy,
	Download,
	FileText,
	PanelLeftClose,
	PanelLeftOpen
} from 'lucide-react';

import type { EmbeddedResource } from '../../types';
import {
	formatByteSize,
	inferMimeType,
	isImageFile,
	previewKind,
	readEmbeddedResource
} from '../../utils/notesStorage';
import {
	parseStructuredText,
	type ParsedItem,
	type ParsedKeyValue
} from '../../utils/resourceParser';

interface ResourceViewProps
{
	resource: EmbeddedResource;
	listOpen: boolean;
	onToggleList: () => void;
}

function renderItem(
	item: ParsedItem,
	keyPrefix: string,
	copiedKey: string | null,
	onCopyText: (key: string, text: string) => void
)
{
	if (item.kind === 'kv')
	{
		const copied = copiedKey === keyPrefix;

		return (
			<div className="ca-res-kv-row" key={keyPrefix}>
				<span className="ca-res-kv-key">{item.key}</span>
				<span className="ca-res-kv-val">{item.value}</span>
				<button
					type="button"
					className="ca-embed-btn ca-res-copy-btn"
					title="copia"
					onClick={() => onCopyText(keyPrefix, item.copyValue)}
				>
					{copied ? <Check size={12} strokeWidth={2} /> : <Copy size={12} strokeWidth={2} />}
				</button>
			</div>
		);
	}

	if (item.kind === 'bullet')
	{
		return (
			<li className="ca-res-bullet" key={keyPrefix}>
				{item.text}
			</li>
		);
	}

	if (item.kind === 'numbered')
	{
		return (
			<div className="ca-res-numbered" key={keyPrefix}>
				<span className="ca-res-num">{item.number}.</span>
				<span className="ca-res-num-text">{item.text}</span>
			</div>
		);
	}

	if (item.kind === 'code')
	{
		const copied = copiedKey === keyPrefix;

		return (
			<div className="ca-res-code-wrap" key={keyPrefix}>
				<button
					type="button"
					className="ca-embed-btn ca-res-code-copy"
					title="copia codice"
					onClick={() => onCopyText(keyPrefix, item.code)}
				>
					{copied ? <Check size={12} strokeWidth={2} /> : <Copy size={12} strokeWidth={2} />}
				</button>
				<pre className="ca-res-code">{item.code}</pre>
			</div>
		);
	}

	if (item.kind === 'label')
	{
		return (
			<div className="ca-res-label" key={keyPrefix}>
				{item.text}
			</div>
		);
	}

	if (item.kind === 'callout')
	{
		return (
			<div className="ca-res-callout" key={keyPrefix}>
				<span className="ca-res-callout-label">{item.label}</span>
				<span className="ca-res-callout-text">{item.text}</span>
			</div>
		);
	}

	return (
		<p className="ca-res-paragraph" key={keyPrefix}>
			{item.text}
		</p>
	);
}

function renderItemList(
	items: ParsedItem[],
	prefix: string,
	copiedKey: string | null,
	onCopyText: (key: string, text: string) => void
)
{
	const rendered: JSX.Element[] = [];
	let bulletBatch: ParsedItem[] = [];
	let kvBatch: ParsedKeyValue[] = [];

	const flushBullets = (key: string): void =>
	{
		if (bulletBatch.length === 0)
		{
			return;
		}

		rendered.push(
			<ul className="ca-res-bullets" key={`${key}-ul`}>
				{bulletBatch.map((entry, idx) =>
					renderItem(entry, `${key}-b-${idx}`, copiedKey, onCopyText))}
			</ul>
		);
		bulletBatch = [];
	};

	const flushKvs = (key: string): void =>
	{
		if (kvBatch.length === 0)
		{
			return;
		}

		rendered.push(
			<div className="ca-res-kv-list" key={`${key}-kvs`}>
				{kvBatch.map((entry, idx) =>
					renderItem(entry, `${key}-kv-${idx}`, copiedKey, onCopyText))}
			</div>
		);
		kvBatch = [];
	};

	items.forEach((item, index) =>
	{
		if (item.kind === 'bullet')
		{
			flushKvs(`${prefix}-${index}`);
			bulletBatch.push(item);
			return;
		}

		if (item.kind === 'kv')
		{
			flushBullets(`${prefix}-${index}`);
			kvBatch.push(item);
			return;
		}

		flushBullets(`${prefix}-${index}`);
		flushKvs(`${prefix}-${index}`);
		rendered.push(renderItem(item, `${prefix}-i-${index}`, copiedKey, onCopyText));
	});

	flushBullets(`${prefix}-end`);
	flushKvs(`${prefix}-end`);
	return rendered;
}

export function ResourceView({ resource, listOpen, onToggleList }: ResourceViewProps)
{
	const [rawMode, setRawMode] = useState(false);
	const [copiedKey, setCopiedKey] = useState<string | null>(null);
	const [binaryUrl, setBinaryUrl] = useState<string | null>(null);

	const isText = resource.text !== null;
	const rawText = resource.text ?? '';
	const mime = inferMimeType(resource.name, '');
	const isImage = !isText && isImageFile(resource.name, mime);
	const kind = previewKind(resource.name, mime);

	const parsed = useMemo(
		() => (isText ? parseStructuredText(rawText, resource.name) : null),
		[isText, rawText, resource.name]
	);

	useEffect(() =>
	{
		if (isText)
		{
			setBinaryUrl(null);
			return;
		}

		let active = true;
		let createdUrl: string | null = null;

		void readEmbeddedResource(resource.name).then((bytes) =>
		{
			if (!active || !bytes)
			{
				return;
			}

			const blob = new Blob([new Uint8Array(bytes)], { type: mime });
			createdUrl = URL.createObjectURL(blob);
			setBinaryUrl(createdUrl);
		});

		return () =>
		{
			active = false;

			if (createdUrl)
			{
				URL.revokeObjectURL(createdUrl);
			}
		};
	}, [isText, mime, resource.name]);

	const copyText = (key: string, value: string): void =>
	{
		void navigator.clipboard.writeText(value).then(() =>
		{
			setCopiedKey(key);
			window.setTimeout(() => setCopiedKey(null), 1500);
		}).catch(() => {});
	};

	const downloadResource = async (): Promise<void> =>
	{
		let url = binaryUrl;
		let temporary = false;

		if (!url)
		{
			const bytes = isText
				? new TextEncoder().encode(rawText)
				: await readEmbeddedResource(resource.name);

			if (!bytes)
			{
				return;
			}

			const blob = new Blob([new Uint8Array(bytes)], { type: mime });
			url = URL.createObjectURL(blob);
			temporary = true;
		}

		const link = document.createElement('a');
		link.href = url;
		link.download = resource.name.split('/').pop() ?? resource.name;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);

		if (temporary)
		{
			URL.revokeObjectURL(url);
		}
	};

	const title = parsed ? parsed.title : resource.name;

	return (
		<div className="ca-notes-editor">
			<div className="ca-notes-editor-head">
				<button
					type="button"
					className="ca-notes-tool-btn"
					title={listOpen ? 'nascondi elenco' : 'mostra elenco'}
					onClick={onToggleList}
				>
					{listOpen
						? <PanelLeftClose size={14} strokeWidth={2} />
						: <PanelLeftOpen size={14} strokeWidth={2} />}
				</button>
				<span className="ca-res-badge">risorsa</span>
				<span className="ca-res-head-title">{title}</span>
				<div className="ca-notes-toolbar">
					<span className="ca-notes-count">{formatByteSize(resource.size)}</span>
					{isText && (
						<>
							<button
								type="button"
								className="ca-notes-tool-btn"
								title={rawMode ? 'vista formattata' : 'testo grezzo'}
								onClick={() => setRawMode((value) => !value)}
							>
								{rawMode
									? <FileText size={14} strokeWidth={2} />
									: <Code size={14} strokeWidth={2} />}
							</button>
							<button
								type="button"
								className="ca-notes-tool-btn"
								title="copia tutto"
								onClick={() => copyText('all', rawText)}
							>
								{copiedKey === 'all'
									? <Check size={14} strokeWidth={2} />
									: <Copy size={14} strokeWidth={2} />}
							</button>
						</>
					)}
					<button
						type="button"
						className="ca-notes-tool-btn"
						title="salva file"
						onClick={() => void downloadResource()}
					>
						<Download size={14} strokeWidth={2} />
					</button>
				</div>
			</div>
			<div className="ca-note-canvas ca-res-canvas">
				{isText && rawMode && <pre className="ca-res-raw">{rawText}</pre>}
				{isText && !rawMode && parsed && parsed.subtitle.length > 0 && (
					<div className="ca-res-subtitle">{parsed.subtitle}</div>
				)}
				{isText && !rawMode && parsed && parsed.sections.map((section, sectionIndex) =>
				{
					const kvItems = section.items.filter(
						(item): item is ParsedKeyValue => item.kind === 'kv'
					);
					const copyBlockText = kvItems
						.map((entry) => `${entry.key}: ${entry.copyValue}`)
						.join('\n');

					return (
						<div className="ca-res-section" key={`${section.title}-${sectionIndex}`}>
							{section.title.length > 0 && (
								<div className="ca-res-section-head">
									<h3 className="ca-res-section-title">{section.title}</h3>
									{kvItems.length > 1 && section.subsections.length === 0 && (
										<button
											type="button"
											className="ca-embed-btn ca-embed-btn-text"
											title="copia blocco"
											onClick={() =>
												copyText(`sec-${sectionIndex}`, copyBlockText)}
										>
											{copiedKey === `sec-${sectionIndex}` ? 'copiato' : 'copia'}
										</button>
									)}
								</div>
							)}
							{section.items.length > 0 && (
								<div className="ca-res-card">
									{renderItemList(
										section.items,
										`s-${sectionIndex}`,
										copiedKey,
										copyText
									)}
								</div>
							)}
							{section.subsections.length > 0 && (
								<div className="ca-res-sub-grid">
									{section.subsections.map((sub, subIndex) => (
										<div className="ca-res-card" key={`${sub.title}-${subIndex}`}>
											<div className="ca-res-sub-title">{sub.title}</div>
											{renderItemList(
												sub.items,
												`s-${sectionIndex}-u-${subIndex}`,
												copiedKey,
												copyText
											)}
										</div>
									))}
								</div>
							)}
						</div>
					);
				})}
				{!isText && binaryUrl && isImage && (
					<img className="ca-embed-image" src={binaryUrl} alt={resource.name} draggable={false} />
				)}
				{!isText && binaryUrl && kind === 'pdf' && (
					<iframe className="ca-embed-pdf" src={binaryUrl} title={resource.name} />
				)}
				{!isText && binaryUrl && kind === 'audio' && (
					<audio className="ca-embed-audio" controls src={binaryUrl} />
				)}
				{!isText && binaryUrl && kind === 'video' && (
					<video className="ca-embed-video" controls src={binaryUrl} />
				)}
				{!isText && binaryUrl && !isImage && kind === 'none' && (
					<div className="ca-embed-empty">
						{resource.name} ({formatByteSize(resource.size)})
					</div>
				)}
			</div>
		</div>
	);
}
