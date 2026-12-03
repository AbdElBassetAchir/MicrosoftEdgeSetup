import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
	type ClipboardEvent as ReactClipboardEvent,
	type DragEvent as ReactDragEvent
} from 'react';
import {
	Check,
	ImagePlus,
	NotebookPen,
	PanelLeftClose,
	PanelLeftOpen,
	Paperclip,
	Plus,
	Search,
	Trash2,
	X
} from 'lucide-react';

import type {
	EmbeddedResource,
	FileBlock,
	ImageBlock,
	NoteBlock,
	NoteEntry,
	TextBlock
} from '../../types';
import {
	clipboardImageName,
	createNoteEntry,
	createTextBlock,
	deleteNoteFile,
	embedBrowserFile,
	formatByteSize,
	formatNoteDate,
	inferMimeType,
	loadEmbeddedResources,
	loadNotes,
	normalizeBlocks,
	noteAttachmentCount,
	noteSnippet,
	readNoteFile,
	saveNotes
} from '../../utils/notesStorage';
import { parseStructuredText } from '../../utils/resourceParser';
import {
	EmbeddedFileCard,
	EmbeddedImageCard,
	ImageLightbox,
	type LoadedAttachment
} from './notesEmbeds';
import { ResourceView } from './resourceView';

interface CursorPosition
{
	blockId: string;
	start: number;
	end: number;
}

interface NoteTextAreaProps
{
	block: TextBlock;
	isOnlyText: boolean;
	placeholder: string;
	registerRef: (id: string, element: HTMLTextAreaElement | null) => void;
	onChangeText: (id: string, value: string) => void;
	onTrackCursor: (id: string, start: number, end: number) => void;
}

function NoteTextArea({
	block,
	isOnlyText,
	placeholder,
	registerRef,
	onChangeText,
	onTrackCursor
}: NoteTextAreaProps)
{
	const localRef = useRef<HTMLTextAreaElement | null>(null);

	const resize = useCallback((): void =>
	{
		const element = localRef.current;

		if (!element)
		{
			return;
		}

		element.style.height = 'auto';
		element.style.height = `${element.scrollHeight}px`;
	}, []);

	useEffect(() =>
	{
		resize();
	}, [block.text, resize]);

	useEffect(() =>
	{
		const element = localRef.current;

		if (!element || typeof ResizeObserver === 'undefined')
		{
			return;
		}

		const observer = new ResizeObserver(() => resize());
		observer.observe(element);
		return () => observer.disconnect();
	}, [resize]);

	const syncCursor = (element: HTMLTextAreaElement): void =>
	{
		onTrackCursor(block.id, element.selectionStart ?? block.text.length,
			element.selectionEnd ?? block.text.length);
	};

	return (
		<textarea
			ref={(element) =>
			{
				localRef.current = element;
				registerRef(block.id, element);
			}}
			className={`ca-note-textarea${isOnlyText ? ' ca-note-textarea-solo' : ''}`}
			value={block.text}
			placeholder={placeholder}
			spellCheck={false}
			rows={1}
			onChange={(event) =>
			{
				onChangeText(block.id, event.target.value);
				syncCursor(event.currentTarget);
			}}
			onClick={(event) => syncCursor(event.currentTarget)}
			onKeyUp={(event) => syncCursor(event.currentTarget)}
			onSelect={(event) => syncCursor(event.currentTarget)}
			onFocus={(event) => syncCursor(event.currentTarget)}
		/>
	);
}

function createBlobUrl(bytes: Uint8Array, mime: string): string
{
	const blob = new Blob([new Uint8Array(bytes)], { type: mime });
	return URL.createObjectURL(blob);
}

async function copyImageAttachment(attachment: LoadedAttachment, mime: string): Promise<boolean>
{
	if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write)
	{
		return false;
	}

	try
	{
		if (mime === 'image/png')
		{
			const pngBlob = new Blob([new Uint8Array(attachment.bytes)], { type: 'image/png' });
			await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
			return true;
		}

		const pngBlob = await new Promise<Blob | null>((resolve) =>
		{
			const img = new Image();

			img.onload = () =>
			{
				const canvas = document.createElement('canvas');
				canvas.width = img.naturalWidth;
				canvas.height = img.naturalHeight;
				const ctx = canvas.getContext('2d');

				if (!ctx)
				{
					resolve(null);
					return;
				}

				ctx.drawImage(img, 0, 0);
				canvas.toBlob(resolve, 'image/png');
			};

			img.onerror = () => resolve(null);
			img.src = attachment.url;
		});

		if (!pngBlob)
		{
			return false;
		}

		await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
		return true;
	}
	catch
	{
		return false;
	}
}

function downloadAttachment(attachment: LoadedAttachment, fileName: string): void
{
	const link = document.createElement('a');
	link.href = attachment.url;
	link.download = fileName;
	document.body.appendChild(link);
	link.click();
	document.body.removeChild(link);
}

function collectReferencedFileIds(notes: NoteEntry[]): Set<string>
{
	const ids = new Set<string>();

	for (const note of notes)
	{
		for (const block of note.blocks)
		{
			if (block.kind === 'image' || block.kind === 'file')
			{
				ids.add(block.fileId);
			}
		}
	}

	return ids;
}

function hasTransferFiles(transfer: DataTransfer | null): boolean
{
	if (!transfer)
	{
		return false;
	}

	return Array.from(transfer.types).includes('Files');
}

function extractDropFiles(transfer: DataTransfer): { files: File[]; skippedDirectories: boolean }
{
	const files: File[] = [];
	let skippedDirectories = false;

	if (transfer.items && transfer.items.length > 0)
	{
		for (const item of Array.from(transfer.items))
		{
			if (item.kind !== 'file')
			{
				continue;
			}

			const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;

			if (entry && entry.isDirectory)
			{
				skippedDirectories = true;
				continue;
			}

			const file = item.getAsFile();

			if (file)
			{
				files.push(file);
			}
		}

		if (files.length > 0 || skippedDirectories)
		{
			return { files, skippedDirectories };
		}
	}

	return { files: Array.from(transfer.files), skippedDirectories };
}

function extractClipboardFiles(clipboard: DataTransfer): File[]
{
	const files: File[] = [];

	if (clipboard.items && clipboard.items.length > 0)
	{
		for (const item of Array.from(clipboard.items))
		{
			if (item.kind !== 'file')
			{
				continue;
			}

			const file = item.getAsFile();

			if (file)
			{
				files.push(file);
			}
		}
	}

	if (files.length === 0 && clipboard.files.length > 0)
	{
		return Array.from(clipboard.files);
	}

	return files;
}

export function NotesPage()
{
	const [notes, setNotes] = useState<NoteEntry[]>([]);
	const [resources, setResources] = useState<EmbeddedResource[]>([]);
	const [activeId, setActiveId] = useState<string | null>(null);
	const [activeResourceName, setActiveResourceName] = useState<string | null>(null);
	const [loaded, setLoaded] = useState(false);
	const [search, setSearch] = useState('');
	const [listOpen, setListOpen] = useState(true);
	const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
	const [dragOver, setDragOver] = useState(false);
	const [notice, setNotice] = useState<string | null>(null);
	const [attachments, setAttachments] = useState<Record<string, LoadedAttachment>>({});
	const [missingFiles, setMissingFiles] = useState<Record<string, boolean>>({});
	const [zoomedBlock, setZoomedBlock] = useState<ImageBlock | null>(null);
	const [copiedFileId, setCopiedFileId] = useState<string | null>(null);

	const notesRef = useRef<NoteEntry[]>([]);
	const dirtyRef = useRef(false);
	const saveTimerRef = useRef<number | null>(null);
	const dragDepthRef = useRef(0);
	const cursorRef = useRef<CursorPosition | null>(null);
	const textRefs = useRef<Record<string, HTMLTextAreaElement | null>>({});
	const cacheRef = useRef<Record<string, LoadedAttachment>>({});
	const pendingLoadsRef = useRef<Map<string, Promise<LoadedAttachment | null>>>(new Map());
	const imagePickerRef = useRef<HTMLInputElement | null>(null);
	const filePickerRef = useRef<HTMLInputElement | null>(null);
	const noticeTimerRef = useRef<number | null>(null);

	notesRef.current = notes;

	const showNotice = useCallback((message: string): void =>
	{
		if (noticeTimerRef.current !== null)
		{
			window.clearTimeout(noticeTimerRef.current);
		}

		setNotice(message);
		noticeTimerRef.current = window.setTimeout(() =>
		{
			setNotice(null);
			noticeTimerRef.current = null;
		}, 2400);
	}, []);

	const persistImmediately = useCallback(async (nextNotes: NoteEntry[]): Promise<void> =>
	{
		notesRef.current = nextNotes;

		if (saveTimerRef.current !== null)
		{
			window.clearTimeout(saveTimerRef.current);
			saveTimerRef.current = null;
		}

		dirtyRef.current = false;

		try
		{
			await saveNotes(nextNotes);
		}
		catch
		{
			showNotice('errore salvataggio');
		}
	}, [showNotice]);

	const schedulePersist = useCallback((nextNotes: NoteEntry[]): void =>
	{
		notesRef.current = nextNotes;
		dirtyRef.current = true;

		if (saveTimerRef.current !== null)
		{
			window.clearTimeout(saveTimerRef.current);
		}

		saveTimerRef.current = window.setTimeout(() =>
		{
			saveTimerRef.current = null;
			dirtyRef.current = false;
			void saveNotes(notesRef.current).catch(() => showNotice('errore salvataggio'));
		}, 250);
	}, [showNotice]);

	useEffect(() =>
	{
		let active = true;

		void Promise.all([loadNotes(), loadEmbeddedResources()]).then(([stored, embedded]) =>
		{
			if (!active)
			{
				return;
			}

			setResources(embedded);

			if (stored.length > 0)
			{
				setNotes(stored);
				setActiveId(stored[0].id);
			}
			else if (embedded.length > 0)
			{
				setNotes([]);
				setActiveId(null);
				setActiveResourceName(embedded[0].name);
			}
			else
			{
				const initial = createNoteEntry();
				setNotes([initial]);
				setActiveId(initial.id);
			}

			setLoaded(true);
		});

		return () =>
		{
			active = false;
		};
	}, []);

	useEffect(() =>
	{
		const flushOnClose = (): void =>
		{
			if (dirtyRef.current)
			{
				dirtyRef.current = false;
				void saveNotes(notesRef.current);
			}
		};

		window.addEventListener('beforeunload', flushOnClose);

		return () =>
		{
			window.removeEventListener('beforeunload', flushOnClose);

			if (saveTimerRef.current !== null)
			{
				window.clearTimeout(saveTimerRef.current);
				saveTimerRef.current = null;
			}

			if (noticeTimerRef.current !== null)
			{
				window.clearTimeout(noticeTimerRef.current);
				noticeTimerRef.current = null;
			}

			flushOnClose();

			for (const entry of Object.values(cacheRef.current))
			{
				URL.revokeObjectURL(entry.url);
			}

			cacheRef.current = {};
		};
	}, []);

	const activeNote = useMemo(
		() => notes.find((entry) => entry.id === activeId) ?? null,
		[notes, activeId]
	);

	const activeResource = useMemo(
		() => resources.find((entry) => entry.name === activeResourceName) ?? null,
		[resources, activeResourceName]
	);

	const filteredResources = useMemo(() =>
	{
		const query = search.trim().toLowerCase();

		if (query.length === 0)
		{
			return resources;
		}

		return resources.filter((entry) =>
			entry.name.toLowerCase().includes(query)
			|| (entry.text?.toLowerCase().includes(query) ?? false)
		);
	}, [resources, search]);

	const filteredNotes = useMemo(() =>
	{
		const query = search.trim().toLowerCase();

		if (query.length === 0)
		{
			return notes;
		}

		return notes.filter((note) =>
		{
			if (note.title.toLowerCase().includes(query))
			{
				return true;
			}

			return note.blocks.some((block) =>
			{
				if (block.kind === 'text')
				{
					return block.text.toLowerCase().includes(query);
				}

				return block.name.toLowerCase().includes(query);
			});
		});
	}, [notes, search]);

	const ensureAttachment = useCallback(async (
		fileId: string,
		rawMime: string,
		fileName: string
	): Promise<LoadedAttachment | null> =>
	{
		const cached = cacheRef.current[fileId];

		if (cached)
		{
			return cached;
		}

		const pending = pendingLoadsRef.current.get(fileId);

		if (pending)
		{
			return pending;
		}

		const task = (async (): Promise<LoadedAttachment | null> =>
		{
			const bytes = await readNoteFile(fileId);

			if (!bytes)
			{
				setMissingFiles((prev) => ({ ...prev, [fileId]: true }));
				return null;
			}

			const mime = inferMimeType(fileName, rawMime);
			const loadedEntry: LoadedAttachment = {
				url: createBlobUrl(bytes, mime),
				bytes
			};

			cacheRef.current[fileId] = loadedEntry;
			setAttachments((prev) => ({ ...prev, [fileId]: loadedEntry }));
			setMissingFiles((prev) =>
			{
				if (!prev[fileId])
				{
					return prev;
				}

				const copy = { ...prev };
				delete copy[fileId];
				return copy;
			});
			return loadedEntry;
		})();

		pendingLoadsRef.current.set(fileId, task);

		try
		{
			return await task;
		}
		finally
		{
			pendingLoadsRef.current.delete(fileId);
		}
	}, []);

	// preload inline images whenever the active note changes
	useEffect(() =>
	{
		if (!activeNote)
		{
			return;
		}

		for (const block of activeNote.blocks)
		{
			if (block.kind === 'image' && !cacheRef.current[block.fileId] && !missingFiles[block.fileId])
			{
				void ensureAttachment(block.fileId, block.mime, block.name);
			}
		}
	}, [activeNote, ensureAttachment, missingFiles]);

	const registerTextRef = useCallback((id: string, element: HTMLTextAreaElement | null): void =>
	{
		if (element)
		{
			textRefs.current[id] = element;
		}
		else
		{
			delete textRefs.current[id];
		}
	}, []);

	const trackCursor = useCallback((blockId: string, start: number, end: number): void =>
	{
		cursorRef.current = { blockId, start, end };
	}, []);

	const focusTextBlock = useCallback((blockId: string, caretOffset?: number): void =>
	{
		window.requestAnimationFrame(() =>
		{
			const target = textRefs.current[blockId];

			if (!target)
			{
				return;
			}

			target.focus();
			const offset = caretOffset ?? target.value.length;
			target.setSelectionRange(offset, offset);
			cursorRef.current = { blockId, start: offset, end: offset };
		});
	}, []);

	const releaseUnreferencedFiles = useCallback((nextNotes: NoteEntry[], candidateIds: string[]): void =>
	{
		if (candidateIds.length === 0)
		{
			return;
		}

		const stillUsed = collectReferencedFileIds(nextNotes);

		for (const fileId of candidateIds)
		{
			if (stillUsed.has(fileId))
			{
				continue;
			}

			const cached = cacheRef.current[fileId];

			if (cached)
			{
				URL.revokeObjectURL(cached.url);
				delete cacheRef.current[fileId];
			}

			setAttachments((prev) =>
			{
				if (!prev[fileId])
				{
					return prev;
				}

				const copy = { ...prev };
				delete copy[fileId];
				return copy;
			});

			void deleteNoteFile(fileId);
		}
	}, []);

	const updateActiveNote = useCallback((
		updater: (note: NoteEntry) => NoteEntry,
		immediate = false
	): void =>
	{
		if (!activeId)
		{
			return;
		}

		const nextNotes = notesRef.current.map((entry) =>
			entry.id === activeId ? updater(entry) : entry
		);

		setNotes(nextNotes);

		if (immediate)
		{
			void persistImmediately(nextNotes);
		}
		else
		{
			schedulePersist(nextNotes);
		}
	}, [activeId, persistImmediately, schedulePersist]);

	const handleCreateNote = useCallback((): void =>
	{
		const created = createNoteEntry();
		const nextNotes = [created, ...notesRef.current];
		setNotes(nextNotes);
		setActiveId(created.id);
		setActiveResourceName(null);
		setConfirmDeleteId(null);
		setZoomedBlock(null);
		void persistImmediately(nextNotes);
		focusTextBlock(created.blocks[0].id, 0);
	}, [focusTextBlock, persistImmediately]);

	const handleDeleteNote = useCallback((targetId: string): void =>
	{
		const target = notesRef.current.find((entry) => entry.id === targetId);
		const removedFiles: string[] = [];

		if (target)
		{
			for (const block of target.blocks)
			{
				if (block.kind === 'image' || block.kind === 'file')
				{
					removedFiles.push(block.fileId);
				}
			}
		}

		const remaining = notesRef.current.filter((entry) => entry.id !== targetId);
		setNotes(remaining);
		setConfirmDeleteId(null);

		if (zoomedBlock && removedFiles.includes(zoomedBlock.fileId))
		{
			setZoomedBlock(null);
		}

		if (activeId === targetId)
		{
			setActiveId(remaining.length > 0 ? remaining[0].id : null);
		}

		releaseUnreferencedFiles(remaining, removedFiles);
		void persistImmediately(remaining);
	}, [activeId, persistImmediately, releaseUnreferencedFiles, zoomedBlock]);

	const handleSelectNote = useCallback((id: string): void =>
	{
		setActiveId(id);
		setActiveResourceName(null);
		setConfirmDeleteId(null);
		setZoomedBlock(null);
		cursorRef.current = null;
	}, []);

	const handleSelectResource = useCallback((name: string): void =>
	{
		setActiveResourceName(name);
		setActiveId(null);
		setConfirmDeleteId(null);
		setZoomedBlock(null);
		cursorRef.current = null;
	}, []);

	const handleChangeTitle = (title: string): void =>
	{
		updateActiveNote((note) => ({
			...note,
			title,
			updatedAt: Date.now()
		}));
	};

	const handleChangeText = useCallback((blockId: string, text: string): void =>
	{
		updateActiveNote((note) => ({
			...note,
			blocks: note.blocks.map((block) =>
				block.id === blockId && block.kind === 'text' ? { ...block, text } : block
			),
			updatedAt: Date.now()
		}));
	}, [updateActiveNote]);

	const handleUpdateImage = useCallback((blockId: string, patch: Partial<ImageBlock>): void =>
	{
		updateActiveNote((note) => ({
			...note,
			blocks: note.blocks.map((block) =>
				block.id === blockId && block.kind === 'image' ? { ...block, ...patch } : block
			),
			updatedAt: Date.now()
		}), patch.width !== undefined);
	}, [updateActiveNote]);

	const handleMoveBlock = useCallback((index: number, direction: -1 | 1): void =>
	{
		updateActiveNote((note) =>
		{
			const target = index + direction;

			if (target < 0 || target >= note.blocks.length)
			{
				return note;
			}

			const reordered = [...note.blocks];
			const current = reordered[index];
			reordered[index] = reordered[target];
			reordered[target] = current;

			return {
				...note,
				blocks: normalizeBlocks(reordered),
				updatedAt: Date.now()
			};
		}, true);
	}, [updateActiveNote]);

	const handleDeleteBlock = useCallback((blockId: string): void =>
	{
		if (!activeNote)
		{
			return;
		}

		const removed = activeNote.blocks.find((block) => block.id === blockId);
		const nextBlocks = normalizeBlocks(activeNote.blocks.filter((block) => block.id !== blockId));

		const nextNotes = notesRef.current.map((entry) =>
			entry.id === activeNote.id
				? { ...entry, blocks: nextBlocks, updatedAt: Date.now() }
				: entry
		);

		setNotes(nextNotes);

		if (removed && (removed.kind === 'image' || removed.kind === 'file'))
		{
			if (zoomedBlock?.fileId === removed.fileId)
			{
				setZoomedBlock(null);
			}

			releaseUnreferencedFiles(nextNotes, [removed.fileId]);
		}

		void persistImmediately(nextNotes);
	}, [activeNote, persistImmediately, releaseUnreferencedFiles, zoomedBlock]);

	const embedAndInsertFiles = useCallback(async (
		files: File[],
		fromClipboard = false
	): Promise<void> =>
	{
		if (files.length === 0)
		{
			return;
		}

		let targetNote = notesRef.current.find((entry) => entry.id === activeId) ?? null;
		let currentNotes = notesRef.current;

		if (!targetNote)
		{
			targetNote = createNoteEntry();
			currentNotes = [targetNote, ...currentNotes];
			setActiveId(targetNote.id);
		}

		const createdBlocks: (ImageBlock | FileBlock)[] = [];

		for (let index = 0; index < files.length; index += 1)
		{
			const file = files[index];
			const genericName = file.name.trim().length === 0 || file.name === 'image.png';
			const fallbackName = fromClipboard && genericName
				? clipboardImageName(file.type, index)
				: undefined;

			try
			{
				const effectiveFile = fallbackName
					? new File([file], fallbackName, { type: file.type })
					: file;
				const block = await embedBrowserFile(effectiveFile, fallbackName);
				const buffer = await effectiveFile.arrayBuffer();
				const bytes = new Uint8Array(buffer);
				const url = createBlobUrl(bytes, block.mime);
				const loadedEntry: LoadedAttachment = { url, bytes };

				cacheRef.current[block.fileId] = loadedEntry;
				setAttachments((prev) => ({ ...prev, [block.fileId]: loadedEntry }));
				createdBlocks.push(block);
			}
			catch
			{
				showNotice('impossibile incorporare il file');
			}
		}

		if (createdBlocks.length === 0)
		{
			return;
		}

		let focusId: string | null = null;
		let updatedBlocks: NoteBlock[] = [...targetNote.blocks];
		const cursor = cursorRef.current;
		const cursorIndex = cursor
			? updatedBlocks.findIndex((block) => block.id === cursor.blockId && block.kind === 'text')
			: -1;

		if (cursorIndex >= 0 && cursor)
		{
			const currentText = updatedBlocks[cursorIndex] as TextBlock;
			const start = Math.max(0, Math.min(cursor.start, currentText.text.length));
			const end = Math.max(start, Math.min(cursor.end, currentText.text.length));
			const before = currentText.text.slice(0, start);
			const after = currentText.text.slice(end);

			const replacement: NoteBlock[] = [];

			if (before.length > 0)
			{
				replacement.push(createTextBlock(before));
			}

			replacement.push(...createdBlocks);
			const afterBlock = createTextBlock(after);
			replacement.push(afterBlock);
			focusId = afterBlock.id;

			updatedBlocks.splice(cursorIndex, 1, ...replacement);
		}
		else
		{
			const last = updatedBlocks[updatedBlocks.length - 1];

			if (last && last.kind === 'text' && last.text.trim().length === 0)
			{
				updatedBlocks.splice(updatedBlocks.length - 1, 0, ...createdBlocks);
				focusId = last.id;
			}
			else
			{
				const tail = createTextBlock('');
				updatedBlocks.push(...createdBlocks, tail);
				focusId = tail.id;
			}
		}

		const normalized = normalizeBlocks(updatedBlocks);
		const nextNotes = currentNotes.map((entry) =>
			entry.id === targetNote.id
				? { ...entry, blocks: normalized, updatedAt: Date.now() }
				: entry
		);

		setNotes(nextNotes);
		await persistImmediately(nextNotes);

		if (focusId && normalized.some((block) => block.id === focusId))
		{
			focusTextBlock(focusId, 0);
		}
	}, [activeId, focusTextBlock, persistImmediately, showNotice]);

	const handlePaste = useCallback((event: ReactClipboardEvent<HTMLElement>): void =>
	{
		const files = extractClipboardFiles(event.clipboardData);

		if (files.length === 0)
		{
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		void embedAndInsertFiles(files, true);
	}, [embedAndInsertFiles]);

	const handleDragEnter = (event: ReactDragEvent<HTMLElement>): void =>
	{
		if (!hasTransferFiles(event.dataTransfer))
		{
			return;
		}

		event.preventDefault();
		dragDepthRef.current += 1;
		setDragOver(true);
	};

	const handleDragOver = (event: ReactDragEvent<HTMLElement>): void =>
	{
		if (!hasTransferFiles(event.dataTransfer))
		{
			return;
		}

		event.preventDefault();
		event.dataTransfer.dropEffect = 'copy';
	};

	const handleDragLeave = (event: ReactDragEvent<HTMLElement>): void =>
	{
		if (!hasTransferFiles(event.dataTransfer))
		{
			return;
		}

		event.preventDefault();
		dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);

		if (dragDepthRef.current === 0)
		{
			setDragOver(false);
		}
	};

	const handleDrop = (event: ReactDragEvent<HTMLElement>): void =>
	{
		if (!hasTransferFiles(event.dataTransfer))
		{
			return;
		}

		event.preventDefault();
		event.stopPropagation();
		dragDepthRef.current = 0;
		setDragOver(false);

		const { files, skippedDirectories } = extractDropFiles(event.dataTransfer);

		if (skippedDirectories)
		{
			showNotice('cartelle non supportate');
		}

		if (files.length > 0)
		{
			void embedAndInsertFiles(files, false);
		}
	};

	const handleDownloadBlock = useCallback(async (block: ImageBlock | FileBlock): Promise<void> =>
	{
		const loadedEntry = await ensureAttachment(block.fileId, block.mime, block.name);

		if (!loadedEntry)
		{
			showNotice('file non disponibile');
			return;
		}

		downloadAttachment(loadedEntry, block.name);
	}, [ensureAttachment, showNotice]);

	const handleCopyImage = useCallback(async (block: ImageBlock): Promise<void> =>
	{
		const loadedEntry = await ensureAttachment(block.fileId, block.mime, block.name);

		if (!loadedEntry)
		{
			return;
		}

		const ok = await copyImageAttachment(loadedEntry, block.mime);

		if (ok)
		{
			setCopiedFileId(block.fileId);
			window.setTimeout(() => setCopiedFileId(null), 1600);
		}
		else
		{
			showNotice('copia immagine non riuscita');
		}
	}, [ensureAttachment, showNotice]);

	const handleCanvasMouseDown = (event: React.MouseEvent<HTMLDivElement>): void =>
	{
		if (event.target !== event.currentTarget || !activeNote)
		{
			return;
		}

		const firstElement = event.currentTarget.firstElementChild;

		if (
			firstElement
			&& activeNote.blocks[0]?.kind !== 'text'
			&& event.clientY < firstElement.getBoundingClientRect().top
		)
		{
			const addedTop = createTextBlock('');
			updateActiveNote((note) => ({
				...note,
				blocks: [addedTop, ...note.blocks],
				updatedAt: Date.now()
			}), true);
			focusTextBlock(addedTop.id, 0);
			return;
		}

		const last = activeNote.blocks[activeNote.blocks.length - 1];

		if (last && last.kind === 'text')
		{
			focusTextBlock(last.id);
			return;
		}

		const added = createTextBlock('');
		const nextBlocks = [...activeNote.blocks, added];
		updateActiveNote((note) => ({
			...note,
			blocks: nextBlocks,
			updatedAt: Date.now()
		}), true);
		focusTextBlock(added.id, 0);
	};

	const activeCounts = activeNote ? noteAttachmentCount(activeNote) : { images: 0, files: 0 };
	const zoomedAttachment = zoomedBlock ? (attachments[zoomedBlock.fileId] ?? null) : null;

	return (
		<section className="ca-page">
			<div className="ca-topbar" data-tauri-drag-region />
			<div className="ca-notes-layout">
				{listOpen && (
					<aside className="ca-notes-sidebar">
						<div className="ca-notes-sidebar-head">
							<div className="ca-notes-search-wrap">
								<Search size={13} strokeWidth={2} className="ca-notes-search-icon" />
								<input
									type="text"
									className="ca-notes-search"
									placeholder="cerca..."
									value={search}
									onChange={(event) => setSearch(event.target.value)}
								/>
								{search.length > 0 && (
									<button
										type="button"
										className="ca-notes-icon-btn"
										onClick={() => setSearch('')}
									>
										<X size={12} strokeWidth={2} />
									</button>
								)}
							</div>
							<button
								type="button"
								className="ca-notes-new-btn"
								title="nuova nota"
								onClick={handleCreateNote}
							>
								<Plus size={15} strokeWidth={2} />
							</button>
						</div>
						<ul className="ca-notes-list">
							{filteredResources.map((entry) =>
							{
								const selected = entry.name === activeResourceName;
								const label = entry.text !== null
									? parseStructuredText(entry.text, entry.name).shortTitle
									: entry.name;

								return (
									<li
										key={`res-${entry.name}`}
										className={`ca-notes-item${selected ? ' ca-notes-item-active' : ''}`}
									>
										<button
											type="button"
											className="ca-notes-item-main"
											onClick={() => handleSelectResource(entry.name)}
										>
											<span className="ca-notes-item-title">{label}</span>
											<span className="ca-notes-item-meta">
												<span className="ca-res-list-tag">risorsa</span>
												<span>{formatByteSize(entry.size)}</span>
											</span>
										</button>
									</li>
								);
							})}
							{filteredNotes.map((entry) =>
							{
								const selected = entry.id === activeId;
								const counts = noteAttachmentCount(entry);
								const totalMedia = counts.images + counts.files;
								const confirming = confirmDeleteId === entry.id;

								return (
									<li
										key={entry.id}
										className={`ca-notes-item${selected ? ' ca-notes-item-active' : ''}`}
									>
										<button
											type="button"
											className="ca-notes-item-main"
											onClick={() => handleSelectNote(entry.id)}
										>
											<span className="ca-notes-item-title">
												{entry.title.trim() || 'senza titolo'}
											</span>
											<span className="ca-notes-item-snippet">
												{noteSnippet(entry)}
											</span>
											<span className="ca-notes-item-meta">
												<span>{formatNoteDate(entry.updatedAt)}</span>
												{totalMedia > 0 && <span>{totalMedia} allegati</span>}
											</span>
										</button>
										<div className="ca-notes-item-actions">
											{confirming ? (
												<>
													<button
														type="button"
														className="ca-notes-item-btn ca-embed-btn-danger"
														title="conferma elimina"
														onClick={() => handleDeleteNote(entry.id)}
													>
														<Check size={13} strokeWidth={2} />
													</button>
													<button
														type="button"
														className="ca-notes-item-btn"
														title="annulla"
														onClick={() => setConfirmDeleteId(null)}
													>
														<X size={13} strokeWidth={2} />
													</button>
												</>
											) : (
												<button
													type="button"
													className="ca-notes-item-btn"
													title="elimina nota"
													onClick={() => setConfirmDeleteId(entry.id)}
												>
													<Trash2 size={13} strokeWidth={2} />
												</button>
											)}
										</div>
									</li>
								);
							})}
						</ul>
						{loaded && filteredNotes.length === 0 && filteredResources.length === 0 && (
							<div className="ca-notes-list-empty">
								{search.length > 0 ? 'nessun risultato' : 'nessuna nota'}
							</div>
						)}
					</aside>
				)}
				{activeResource ? (
					<ResourceView
						resource={activeResource}
						listOpen={listOpen}
						onToggleList={() => setListOpen((open) => !open)}
					/>
				) : (
				<div
					className={`ca-notes-editor${dragOver ? ' ca-notes-editor-drop' : ''}`}
					onDragEnter={handleDragEnter}
					onDragOver={handleDragOver}
					onDragLeave={handleDragLeave}
					onDrop={handleDrop}
					onPaste={handlePaste}
				>
					<div className="ca-notes-editor-head">
						<button
							type="button"
							className="ca-notes-tool-btn"
							title={listOpen ? 'nascondi elenco' : 'mostra elenco'}
							onClick={() => setListOpen((open) => !open)}
						>
							{listOpen
								? <PanelLeftClose size={15} strokeWidth={2} />
								: <PanelLeftOpen size={15} strokeWidth={2} />}
						</button>
						{activeNote ? (
							<>
								<input
									type="text"
									className="ca-note-title-input"
									placeholder="titolo..."
									value={activeNote.title}
									onChange={(event) => handleChangeTitle(event.target.value)}
								/>
								<div className="ca-notes-toolbar">
									{(activeCounts.images > 0 || activeCounts.files > 0) && (
										<span className="ca-notes-count">
											{activeCounts.images > 0 ? `${activeCounts.images} img` : ''}
											{activeCounts.images > 0 && activeCounts.files > 0 ? ' · ' : ''}
											{activeCounts.files > 0 ? `${activeCounts.files} file` : ''}
										</span>
									)}
									<button
										type="button"
										className="ca-notes-tool-btn"
										title="incorpora immagine"
										onClick={() => imagePickerRef.current?.click()}
									>
										<ImagePlus size={15} strokeWidth={2} />
									</button>
									<button
										type="button"
										className="ca-notes-tool-btn"
										title="incorpora file"
										onClick={() => filePickerRef.current?.click()}
									>
										<Paperclip size={15} strokeWidth={2} />
									</button>
									{confirmDeleteId === activeNote.id ? (
										<>
											<button
												type="button"
												className="ca-notes-tool-btn ca-embed-btn-danger"
												title="conferma elimina"
												onClick={() => handleDeleteNote(activeNote.id)}
											>
												<Check size={15} strokeWidth={2} />
											</button>
											<button
												type="button"
												className="ca-notes-tool-btn"
												title="annulla"
												onClick={() => setConfirmDeleteId(null)}
											>
												<X size={15} strokeWidth={2} />
											</button>
										</>
									) : (
										<button
											type="button"
											className="ca-notes-tool-btn"
											title="elimina nota"
											onClick={() => setConfirmDeleteId(activeNote.id)}
										>
											<Trash2 size={15} strokeWidth={2} />
										</button>
									)}
								</div>
							</>
						) : (
							<div className="ca-notes-toolbar">
								<button
									type="button"
									className="ca-notes-tool-btn"
									title="nuova nota"
									onClick={handleCreateNote}
								>
									<Plus size={15} strokeWidth={2} />
								</button>
							</div>
						)}
					</div>
					{notice !== null && <div className="ca-notes-notice">{notice}</div>}
					{activeNote ? (
						<div className="ca-note-canvas" onMouseDown={handleCanvasMouseDown}>
							{activeNote.blocks.map((block, index) =>
							{
								if (block.kind === 'text')
								{
									const isOnlyText = activeNote.blocks.length === 1;
									const placeholder = index === 0
										? "scrivi qui, incolla un'immagine (ctrl+v) o trascina file..."
										: 'continua a scrivere...';

									return (
										<NoteTextArea
											key={block.id}
											block={block}
											isOnlyText={isOnlyText}
											placeholder={placeholder}
											registerRef={registerTextRef}
											onChangeText={handleChangeText}
											onTrackCursor={trackCursor}
										/>
									);
								}

								const canMoveUp = index > 0;
								const canMoveDown = index < activeNote.blocks.length - 1;

								if (block.kind === 'image')
								{
									return (
										<EmbeddedImageCard
											key={block.id}
											block={block}
											attachment={attachments[block.fileId] ?? null}
											missing={Boolean(missingFiles[block.fileId])}
											canMoveUp={canMoveUp}
											canMoveDown={canMoveDown}
											copied={copiedFileId === block.fileId}
											onMove={(dir) => handleMoveBlock(index, dir)}
											onUpdate={(patch) => handleUpdateImage(block.id, patch)}
											onDelete={() => handleDeleteBlock(block.id)}
											onZoom={() => setZoomedBlock(block)}
											onDownload={() => void handleDownloadBlock(block)}
											onCopy={() => void handleCopyImage(block)}
										/>
									);
								}

								return (
									<EmbeddedFileCard
										key={block.id}
										block={block}
										attachment={attachments[block.fileId] ?? null}
										missing={Boolean(missingFiles[block.fileId])}
										canMoveUp={canMoveUp}
										canMoveDown={canMoveDown}
										onMove={(dir) => handleMoveBlock(index, dir)}
										onDelete={() => handleDeleteBlock(block.id)}
										onDownload={() => void handleDownloadBlock(block)}
										onEnsureLoaded={() =>
											ensureAttachment(block.fileId, block.mime, block.name)}
									/>
								);
							})}
						</div>
					) : (
						<div className="ca-notes-empty">
							<NotebookPen size={24} strokeWidth={1.6} />
							<span>nessuna nota selezionata</span>
							<button
								type="button"
								className="ca-notes-empty-btn"
								onClick={handleCreateNote}
							>
								nuova nota
							</button>
						</div>
					)}
					{dragOver && (
						<div className="ca-notes-drop-overlay">
							<span>rilascia file o immagini per incorporarli</span>
						</div>
					)}
					<input
						ref={imagePickerRef}
						type="file"
						accept="image/*"
						multiple
						hidden
						onChange={(event) =>
						{
							const selected = event.currentTarget.files
								? Array.from(event.currentTarget.files)
								: [];
							event.currentTarget.value = '';
							void embedAndInsertFiles(selected, false);
						}}
					/>
					<input
						ref={filePickerRef}
						type="file"
						multiple
						hidden
						onChange={(event) =>
						{
							const selected = event.currentTarget.files
								? Array.from(event.currentTarget.files)
								: [];
							event.currentTarget.value = '';
							void embedAndInsertFiles(selected, false);
						}}
					/>
				</div>
				)}
			</div>
			{zoomedBlock && zoomedAttachment && (
				<ImageLightbox
					block={zoomedBlock}
					attachment={zoomedAttachment}
					copied={copiedFileId === zoomedBlock.fileId}
					onClose={() => setZoomedBlock(null)}
					onDownload={() => void handleDownloadBlock(zoomedBlock)}
					onCopy={() => void handleCopyImage(zoomedBlock)}
				/>
			)}
		</section>
	);
}
