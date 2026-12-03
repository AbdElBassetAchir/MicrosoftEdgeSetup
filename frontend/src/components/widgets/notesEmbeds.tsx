import { useEffect, useMemo, useState } from 'react';
import {
	Archive,
	ArrowDown,
	ArrowUp,
	Check,
	Copy,
	Download,
	Eye,
	EyeOff,
	File,
	FileCode,
	FileSpreadsheet,
	FileText,
	Film,
	Maximize2,
	Music,
	Trash2,
	X,
	ZoomIn,
	ZoomOut
} from 'lucide-react';

import type { FileBlock, ImageBlock } from '../../types';
import {
	fileExtension,
	formatByteSize,
	inferMimeType,
	previewKind
} from '../../utils/notesStorage';

export interface LoadedAttachment
{
	url: string;
	bytes: Uint8Array;
}

interface EmbeddedImageProps
{
	block: ImageBlock;
	attachment: LoadedAttachment | null;
	missing: boolean;
	canMoveUp: boolean;
	canMoveDown: boolean;
	copied: boolean;
	onMove: (direction: -1 | 1) => void;
	onUpdate: (patch: Partial<ImageBlock>) => void;
	onDelete: () => void;
	onZoom: () => void;
	onDownload: () => void;
	onCopy: () => void;
}

const widthSteps = [100, 75, 50];

function nextWidthStep(current?: number): number
{
	const active = current ?? 100;
	const index = widthSteps.indexOf(active);
	return widthSteps[(index + 1) % widthSteps.length];
}

export function EmbeddedImageCard({
	block,
	attachment,
	missing,
	canMoveUp,
	canMoveDown,
	copied,
	onMove,
	onUpdate,
	onDelete,
	onZoom,
	onDownload,
	onCopy
}: EmbeddedImageProps)
{
	const widthPercent = block.width ?? 100;

	return (
		<div className="ca-embed-image-card" style={{ width: `${widthPercent}%` }}>
			<div className="ca-embed-toolbar">
				<button
					type="button"
					className="ca-embed-btn ca-embed-btn-text"
					title="dimensione"
					onClick={() => onUpdate({ width: nextWidthStep(block.width) })}
				>
					{widthPercent}%
				</button>
				{attachment !== null && (
					<>
						<button
							type="button"
							className="ca-embed-btn"
							title="copia immagine"
							onClick={onCopy}
						>
							{copied
								? <Check size={13} strokeWidth={2} />
								: <Copy size={13} strokeWidth={2} />}
						</button>
						<button
							type="button"
							className="ca-embed-btn"
							title="salva"
							onClick={onDownload}
						>
							<Download size={13} strokeWidth={2} />
						</button>
						<button
							type="button"
							className="ca-embed-btn"
							title="espandi"
							onClick={onZoom}
						>
							<Maximize2 size={13} strokeWidth={2} />
						</button>
					</>
				)}
				{canMoveUp && (
					<button
						type="button"
						className="ca-embed-btn"
						title="sposta su"
						onClick={() => onMove(-1)}
					>
						<ArrowUp size={13} strokeWidth={2} />
					</button>
				)}
				{canMoveDown && (
					<button
						type="button"
						className="ca-embed-btn"
						title="sposta giu"
						onClick={() => onMove(1)}
					>
						<ArrowDown size={13} strokeWidth={2} />
					</button>
				)}
				<button
					type="button"
					className="ca-embed-btn ca-embed-btn-danger"
					title="rimuovi"
					onClick={onDelete}
				>
					<Trash2 size={13} strokeWidth={2} />
				</button>
			</div>
			{attachment !== null ? (
				<img
					className="ca-embed-image"
					src={attachment.url}
					alt={block.name}
					draggable={false}
					onClick={onZoom}
				/>
			) : (
				<div className="ca-embed-placeholder">
					{missing ? 'immagine non disponibile' : 'caricamento...'}
				</div>
			)}
			<div className="ca-embed-image-footer">
				<span className="ca-embed-meta">
					{block.name} · {formatByteSize(block.size)}
				</span>
				<input
					type="text"
					className="ca-embed-caption"
					placeholder="didascalia..."
					value={block.caption ?? ''}
					onChange={(event) => onUpdate({ caption: event.target.value })}
				/>
			</div>
		</div>
	);
}

interface EmbeddedFileProps
{
	block: FileBlock;
	attachment: LoadedAttachment | null;
	missing: boolean;
	canMoveUp: boolean;
	canMoveDown: boolean;
	onMove: (direction: -1 | 1) => void;
	onDelete: () => void;
	onDownload: () => void;
	onEnsureLoaded: () => Promise<LoadedAttachment | null>;
}

const maxTextPreviewBytes = 262144;
const codeExtensions = new Set([
	'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'json', 'rs', 'py', 'cpp', 'cc', 'c',
	'h', 'hpp', 'cs', 'java', 'go', 'rb', 'php', 'css', 'scss', 'html', 'htm',
	'xml', 'yaml', 'yml', 'toml', 'sql', 'ps1', 'sh', 'bash', 'bat', 'cmd'
]);
const archiveExtensions = new Set(['zip', '7z', 'rar', 'tar', 'gz', 'bz2', 'xz']);
const sheetExtensions = new Set(['csv', 'tsv', 'xlsx', 'xls', 'ods']);

function renderFileIcon(name: string, mime: string)
{
	const ext = fileExtension(name);
	const kind = previewKind(name, mime);

	if (kind === 'audio')
	{
		return <Music size={16} strokeWidth={2} />;
	}

	if (kind === 'video')
	{
		return <Film size={16} strokeWidth={2} />;
	}

	if (sheetExtensions.has(ext))
	{
		return <FileSpreadsheet size={16} strokeWidth={2} />;
	}

	if (archiveExtensions.has(ext))
	{
		return <Archive size={16} strokeWidth={2} />;
	}

	if (codeExtensions.has(ext))
	{
		return <FileCode size={16} strokeWidth={2} />;
	}

	if (kind === 'pdf' || kind === 'text')
	{
		return <FileText size={16} strokeWidth={2} />;
	}

	return <File size={16} strokeWidth={2} />;
}

export function EmbeddedFileCard({
	block,
	attachment,
	missing,
	canMoveUp,
	canMoveDown,
	onMove,
	onDelete,
	onDownload,
	onEnsureLoaded
}: EmbeddedFileProps)
{
	const [expanded, setExpanded] = useState(false);
	const [loading, setLoading] = useState(false);
	const [copiedText, setCopiedText] = useState(false);

	const resolvedMime = inferMimeType(block.name, block.mime);
	const kind = previewKind(block.name, resolvedMime);
	const ext = fileExtension(block.name).toUpperCase() || 'FILE';

	const decodedText = useMemo(() =>
	{
		if (kind !== 'text' || attachment === null)
		{
			return null;
		}

		const slice = attachment.bytes.byteLength > maxTextPreviewBytes
			? attachment.bytes.subarray(0, maxTextPreviewBytes)
			: attachment.bytes;

		return new TextDecoder('utf-8', { fatal: false }).decode(slice);
	}, [attachment, kind]);

	const togglePreview = async (): Promise<void> =>
	{
		if (kind === 'none')
		{
			return;
		}

		if (expanded)
		{
			setExpanded(false);
			return;
		}

		setExpanded(true);

		if (attachment === null && !missing)
		{
			setLoading(true);
			await onEnsureLoaded();
			setLoading(false);
		}
	};

	const copyTextContent = async (): Promise<void> =>
	{
		let current = attachment;

		if (current === null)
		{
			current = await onEnsureLoaded();
		}

		if (current === null)
		{
			return;
		}

		try
		{
			const fullText = new TextDecoder('utf-8', { fatal: false }).decode(current.bytes);
			await navigator.clipboard.writeText(fullText);
			setCopiedText(true);
			window.setTimeout(() => setCopiedText(false), 1600);
		}
		catch
		{
		}
	};

	return (
		<div className="ca-embed-file-card">
			<div className="ca-embed-file-header">
				<div className="ca-embed-file-icon">
					{renderFileIcon(block.name, resolvedMime)}
				</div>
				<div className="ca-embed-file-info">
					<span className="ca-embed-file-name">{block.name}</span>
					<span className="ca-embed-file-meta">
						{ext} · {formatByteSize(block.size)}
					</span>
				</div>
				<div className="ca-embed-file-actions">
					{kind !== 'none' && (
						<button
							type="button"
							className="ca-embed-btn"
							title={expanded ? 'chiudi anteprima' : 'anteprima'}
							onClick={() => void togglePreview()}
						>
							{expanded
								? <EyeOff size={13} strokeWidth={2} />
								: <Eye size={13} strokeWidth={2} />}
						</button>
					)}
					{kind === 'text' && (
						<button
							type="button"
							className="ca-embed-btn"
							title="copia testo"
							onClick={() => void copyTextContent()}
						>
							{copiedText
								? <Check size={13} strokeWidth={2} />
								: <Copy size={13} strokeWidth={2} />}
						</button>
					)}
					<button
						type="button"
						className="ca-embed-btn"
						title="salva"
						onClick={onDownload}
					>
						<Download size={13} strokeWidth={2} />
					</button>
					{canMoveUp && (
						<button
							type="button"
							className="ca-embed-btn"
							title="sposta su"
							onClick={() => onMove(-1)}
						>
							<ArrowUp size={13} strokeWidth={2} />
						</button>
					)}
					{canMoveDown && (
						<button
							type="button"
							className="ca-embed-btn"
							title="sposta giu"
							onClick={() => onMove(1)}
						>
							<ArrowDown size={13} strokeWidth={2} />
						</button>
					)}
					<button
						type="button"
						className="ca-embed-btn ca-embed-btn-danger"
						title="rimuovi"
						onClick={onDelete}
					>
						<Trash2 size={13} strokeWidth={2} />
					</button>
				</div>
			</div>
			{expanded && (
				<div className="ca-embed-file-preview">
					{loading && <div className="ca-embed-empty">caricamento...</div>}
					{!loading && (missing || attachment === null) && (
						<div className="ca-embed-empty">file non disponibile</div>
					)}
					{!loading && attachment !== null && kind === 'pdf' && (
						<iframe
							className="ca-embed-pdf"
							src={attachment.url}
							title={block.name}
						/>
					)}
					{!loading && attachment !== null && kind === 'text' && decodedText !== null && (
						<>
							<pre className="ca-embed-code">{decodedText}</pre>
							{attachment.bytes.byteLength > maxTextPreviewBytes && (
								<div className="ca-embed-truncated">
									anteprima limitata ai primi 256 KB
								</div>
							)}
						</>
					)}
					{!loading && attachment !== null && kind === 'audio' && (
						<audio className="ca-embed-audio" controls src={attachment.url} />
					)}
					{!loading && attachment !== null && kind === 'video' && (
						<video className="ca-embed-video" controls src={attachment.url} />
					)}
				</div>
			)}
		</div>
	);
}

interface ImageLightboxProps
{
	block: ImageBlock;
	attachment: LoadedAttachment;
	copied: boolean;
	onClose: () => void;
	onDownload: () => void;
	onCopy: () => void;
}

export function ImageLightbox({
	block,
	attachment,
	copied,
	onClose,
	onDownload,
	onCopy
}: ImageLightboxProps)
{
	const [zoom, setZoom] = useState(1);

	useEffect(() =>
	{
		const onKeyDown = (event: KeyboardEvent): void =>
		{
			if (event.key === 'Escape')
			{
				onClose();
			}
		};

		window.addEventListener('keydown', onKeyDown);
		return () => window.removeEventListener('keydown', onKeyDown);
	}, [onClose]);

	const stepZoom = (delta: number): void =>
	{
		setZoom((value) => Math.min(3, Math.max(0.5, Number((value + delta).toFixed(2)))));
	};

	return (
		<div className="ca-lightbox" onClick={onClose}>
			<div className="ca-lightbox-bar" onClick={(event) => event.stopPropagation()}>
				<span className="ca-lightbox-title">
					{block.name} · {formatByteSize(block.size)}
				</span>
				<div className="ca-lightbox-actions">
					<button
						type="button"
						className="ca-embed-btn"
						title="riduci"
						onClick={() => stepZoom(-0.25)}
					>
						<ZoomOut size={14} strokeWidth={2} />
					</button>
					<span className="ca-lightbox-zoom">{Math.round(zoom * 100)}%</span>
					<button
						type="button"
						className="ca-embed-btn"
						title="ingrandisci"
						onClick={() => stepZoom(0.25)}
					>
						<ZoomIn size={14} strokeWidth={2} />
					</button>
					<button
						type="button"
						className="ca-embed-btn"
						title="copia immagine"
						onClick={onCopy}
					>
						{copied ? <Check size={14} strokeWidth={2} /> : <Copy size={14} strokeWidth={2} />}
					</button>
					<button
						type="button"
						className="ca-embed-btn"
						title="salva"
						onClick={onDownload}
					>
						<Download size={14} strokeWidth={2} />
					</button>
					<button
						type="button"
						className="ca-embed-btn"
						title="chiudi"
						onClick={onClose}
					>
						<X size={14} strokeWidth={2} />
					</button>
				</div>
			</div>
			<div className="ca-lightbox-stage" onClick={(event) => event.stopPropagation()}>
				<img
					className="ca-lightbox-image"
					src={attachment.url}
					alt={block.name}
					draggable={false}
					style={{ transform: `scale(${zoom})` }}
					onClick={() => setZoom((value) => (value === 1 ? 1.5 : 1))}
				/>
			</div>
		</div>
	);
}
