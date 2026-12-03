import { invoke } from '@tauri-apps/api/core';

import type {
	EmbeddedResource,
	FileBlock,
	ImageBlock,
	NoteBlock,
	NoteEntry,
	TextBlock
} from '../types';
import { isTauriRuntime } from './backend';

export type FilePreviewKind = 'pdf' | 'text' | 'audio' | 'video' | 'none';

const dbName = 'captureAuditKitNotes';
const dbVersion = 1;
const metaStore = 'meta';
const filesStore = 'files';
const notesKey = 'notes';

const imageExtensions = new Set([
	'png',
	'jpg',
	'jpeg',
	'gif',
	'webp',
	'bmp',
	'svg',
	'ico',
	'avif'
]);

const textExtensions = new Set([
	'txt',
	'md',
	'markdown',
	'json',
	'csv',
	'tsv',
	'xml',
	'yaml',
	'yml',
	'toml',
	'ini',
	'cfg',
	'conf',
	'log',
	'ts',
	'tsx',
	'js',
	'jsx',
	'mjs',
	'cjs',
	'rs',
	'py',
	'cpp',
	'cc',
	'c',
	'h',
	'hpp',
	'cs',
	'java',
	'go',
	'rb',
	'php',
	'css',
	'scss',
	'html',
	'htm',
	'sql',
	'ps1',
	'sh',
	'bash',
	'zsh',
	'bat',
	'cmd',
	'env',
	'lock'
]);

const audioExtensions = new Set(['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus']);
const videoExtensions = new Set(['mp4', 'webm', 'mov', 'mkv', 'ogv']);

const mimeByExtension: Record<string, string> =
{
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp',
	bmp: 'image/bmp',
	svg: 'image/svg+xml',
	ico: 'image/x-icon',
	avif: 'image/avif',
	pdf: 'application/pdf',
	txt: 'text/plain',
	md: 'text/markdown',
	markdown: 'text/markdown',
	json: 'application/json',
	csv: 'text/csv',
	xml: 'application/xml',
	html: 'text/html',
	htm: 'text/html',
	css: 'text/css',
	js: 'text/javascript',
	ts: 'text/plain',
	tsx: 'text/plain',
	mp3: 'audio/mpeg',
	wav: 'audio/wav',
	ogg: 'audio/ogg',
	m4a: 'audio/mp4',
	flac: 'audio/flac',
	mp4: 'video/mp4',
	webm: 'video/webm',
	mov: 'video/quicktime'
};

function openNotesDb(): Promise<IDBDatabase>
{
	return new Promise((resolve, reject) =>
	{
		const request = window.indexedDB.open(dbName, dbVersion);

		request.onupgradeneeded = () =>
		{
			const db = request.result;

			if (!db.objectStoreNames.contains(metaStore))
			{
				db.createObjectStore(metaStore);
			}

			if (!db.objectStoreNames.contains(filesStore))
			{
				db.createObjectStore(filesStore);
			}
		};

		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error('indexeddb open failed'));
	});
}

async function idbGet<T>(storeName: string, key: string): Promise<T | undefined>
{
	const db = await openNotesDb();

	return new Promise((resolve, reject) =>
	{
		const tx = db.transaction(storeName, 'readonly');
		const req = tx.objectStore(storeName).get(key);

		req.onsuccess = () => resolve(req.result as T | undefined);
		req.onerror = () => reject(req.error ?? new Error('indexeddb read failed'));
		tx.oncomplete = () => db.close();
		tx.onabort = () => db.close();
	});
}

async function idbPut(storeName: string, key: string, value: unknown): Promise<void>
{
	const db = await openNotesDb();

	return new Promise((resolve, reject) =>
	{
		const tx = db.transaction(storeName, 'readwrite');
		tx.objectStore(storeName).put(value, key);

		tx.oncomplete = () =>
		{
			db.close();
			resolve();
		};

		tx.onerror = () =>
		{
			db.close();
			reject(tx.error ?? new Error('indexeddb write failed'));
		};
	});
}

async function idbDelete(storeName: string, key: string): Promise<void>
{
	const db = await openNotesDb();

	return new Promise((resolve, reject) =>
	{
		const tx = db.transaction(storeName, 'readwrite');
		tx.objectStore(storeName).delete(key);

		tx.oncomplete = () =>
		{
			db.close();
			resolve();
		};

		tx.onerror = () =>
		{
			db.close();
			reject(tx.error ?? new Error('indexeddb delete failed'));
		};
	});
}

export function createId(): string
{
	if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
	{
		return crypto.randomUUID();
	}

	return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createTextBlock(text = ''): TextBlock
{
	return {
		id: createId(),
		kind: 'text',
		text
	};
}

export function createNoteEntry(title = '', initialText = ''): NoteEntry
{
	const now = Date.now();

	return {
		id: createId(),
		title,
		blocks: [createTextBlock(initialText)],
		createdAt: now,
		updatedAt: now
	};
}

export function normalizeBlocks(blocks: NoteBlock[]): NoteBlock[]
{
	const merged: NoteBlock[] = [];

	for (const block of blocks)
	{
		const previous = merged[merged.length - 1];

		if (block.kind === 'text' && previous && previous.kind === 'text')
		{
			const joined = previous.text.length > 0 && block.text.length > 0
				? `${previous.text}\n${block.text}`
				: `${previous.text}${block.text}`;

			merged[merged.length - 1] = {
				...previous,
				text: joined
			};
			continue;
		}

		merged.push(block);
	}

	if (merged.length === 0)
	{
		merged.push(createTextBlock());
	}

	return merged;
}

function isValidBlock(raw: unknown): raw is NoteBlock
{
	if (typeof raw !== 'object' || raw === null)
	{
		return false;
	}

	const candidate = raw as Record<string, unknown>;

	if (typeof candidate.id !== 'string' || typeof candidate.kind !== 'string')
	{
		return false;
	}

	if (candidate.kind === 'text')
	{
		return typeof candidate.text === 'string';
	}

	if (candidate.kind === 'image' || candidate.kind === 'file')
	{
		return typeof candidate.fileId === 'string'
			&& typeof candidate.name === 'string'
			&& typeof candidate.mime === 'string'
			&& typeof candidate.size === 'number';
	}

	return false;
}

function parseNotesPayload(raw: string): NoteEntry[]
{
	try
	{
		const parsed = JSON.parse(raw) as unknown;

		if (!Array.isArray(parsed))
		{
			return [];
		}

		const valid: NoteEntry[] = [];

		for (const item of parsed)
		{
			if (typeof item !== 'object' || item === null)
			{
				continue;
			}

			const record = item as Record<string, unknown>;

			if (typeof record.id !== 'string' || !Array.isArray(record.blocks))
			{
				continue;
			}

			const blocks = record.blocks.filter(isValidBlock);

			valid.push({
				id: record.id,
				title: typeof record.title === 'string' ? record.title : '',
				blocks: normalizeBlocks(blocks),
				createdAt: typeof record.createdAt === 'number' ? record.createdAt : Date.now(),
				updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : Date.now()
			});
		}

		valid.sort((left, right) => right.updatedAt - left.updatedAt);
		return valid;
	}
	catch
	{
		return [];
	}
}

export async function loadNotes(): Promise<NoteEntry[]>
{
	if (isTauriRuntime())
	{
		const raw = await invoke<string>('notes_load');
		return parseNotesPayload(raw);
	}

	const raw = await idbGet<string>(metaStore, notesKey);
	return raw ? parseNotesPayload(raw) : [];
}

export async function saveNotes(notes: NoteEntry[]): Promise<void>
{
	const payload = JSON.stringify(notes);

	if (isTauriRuntime())
	{
		await invoke('notes_save', { data: payload });
		return;
	}

	await idbPut(metaStore, notesKey, payload);
}

export async function saveNoteFile(id: string, data: Uint8Array): Promise<void>
{
	if (isTauriRuntime())
	{
		await invoke('notes_write_file', data, {
			headers: {
				'x-file-id': id
			}
		});
		return;
	}

	await idbPut(filesStore, id, data);
}

export async function readNoteFile(id: string): Promise<Uint8Array | null>
{
	try
	{
		if (isTauriRuntime())
		{
			const result = await invoke<ArrayBuffer | Uint8Array>('notes_read_file', { id });
			return result instanceof Uint8Array ? result : new Uint8Array(result);
		}

		const stored = await idbGet<Uint8Array | ArrayBuffer>(filesStore, id);

		if (!stored)
		{
			return null;
		}

		return stored instanceof Uint8Array ? stored : new Uint8Array(stored);
	}
	catch
	{
		return null;
	}
}

export async function deleteNoteFile(id: string): Promise<void>
{
	try
	{
		if (isTauriRuntime())
		{
			await invoke('notes_delete_file', { id });
			return;
		}

		await idbDelete(filesStore, id);
	}
	catch
	{
	}
}

export async function loadEmbeddedResources(): Promise<EmbeddedResource[]>
{
	if (!isTauriRuntime())
	{
		return [];
	}

	try
	{
		return await invoke<EmbeddedResource[]>('notes_resources');
	}
	catch
	{
		return [];
	}
}

export async function readEmbeddedResource(name: string): Promise<Uint8Array | null>
{
	if (!isTauriRuntime())
	{
		return null;
	}

	try
	{
		const result = await invoke<ArrayBuffer | Uint8Array>('notes_read_resource', { name });
		return result instanceof Uint8Array ? result : new Uint8Array(result);
	}
	catch
	{
		return null;
	}
}

export function fileExtension(name: string): string
{
	const index = name.lastIndexOf('.');
	return index > 0 && index < name.length - 1 ? name.slice(index + 1).toLowerCase() : '';
}

export function inferMimeType(name: string, mime: string): string
{
	const clean = mime.trim().toLowerCase();

	if (clean.length > 0 && clean !== 'application/octet-stream')
	{
		return clean;
	}

	const ext = fileExtension(name);
	return mimeByExtension[ext] ?? (clean.length > 0 ? clean : 'application/octet-stream');
}

export function isImageFile(name: string, mime: string): boolean
{
	const resolved = inferMimeType(name, mime);
	return resolved.startsWith('image/') || imageExtensions.has(fileExtension(name));
}

export function previewKind(name: string, mime: string): FilePreviewKind
{
	const resolved = inferMimeType(name, mime);
	const ext = fileExtension(name);

	if (resolved === 'application/pdf' || ext === 'pdf')
	{
		return 'pdf';
	}

	if (resolved.startsWith('audio/') || audioExtensions.has(ext))
	{
		return 'audio';
	}

	if (resolved.startsWith('video/') || videoExtensions.has(ext))
	{
		return 'video';
	}

	if (
		resolved.startsWith('text/')
		|| resolved === 'application/json'
		|| resolved === 'application/xml'
		|| resolved === 'application/javascript'
		|| textExtensions.has(ext)
	)
	{
		return 'text';
	}

	return 'none';
}

export function formatByteSize(bytes: number): string
{
	if (bytes < 1024)
	{
		return `${bytes} B`;
	}

	if (bytes < 1024 * 1024)
	{
		return `${(bytes / 1024).toFixed(1)} KB`;
	}

	if (bytes < 1024 * 1024 * 1024)
	{
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatNoteDate(timestamp: number): string
{
	const date = new Date(timestamp);
	const now = new Date();
	const sameDay = date.getFullYear() === now.getFullYear()
		&& date.getMonth() === now.getMonth()
		&& date.getDate() === now.getDate();

	if (sameDay)
	{
		return date.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' });
	}

	return date.toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit' });
}

export function noteAttachmentCount(note: NoteEntry): { images: number; files: number }
{
	let images = 0;
	let files = 0;

	for (const block of note.blocks)
	{
		if (block.kind === 'image')
		{
			images += 1;
		}
		else if (block.kind === 'file')
		{
			files += 1;
		}
	}

	return { images, files };
}

export function noteSnippet(note: NoteEntry): string
{
	for (const block of note.blocks)
	{
		if (block.kind === 'text')
		{
			const line = block.text.trim().split('\n')[0]?.trim() ?? '';

			if (line.length > 0)
			{
				return line;
			}
		}
	}

	const { images, files } = noteAttachmentCount(note);
	const parts: string[] = [];

	if (images > 0)
	{
		parts.push(images === 1 ? '1 immagine' : `${images} immagini`);
	}

	if (files > 0)
	{
		parts.push(files === 1 ? '1 file' : `${files} file`);
	}

	return parts.length > 0 ? parts.join(' · ') : 'nota vuota';
}

export function clipboardImageName(mime: string, index: number): string
{
	const now = new Date();
	const stamp = [
		String(now.getHours()).padStart(2, '0'),
		String(now.getMinutes()).padStart(2, '0'),
		String(now.getSeconds()).padStart(2, '0')
	].join('');
	const suffix = index > 0 ? `-${index + 1}` : '';
	const ext = mime.includes('jpeg') ? 'jpg' : mime.includes('webp') ? 'webp' : 'png';

	return `immagine-${stamp}${suffix}.${ext}`;
}

export async function embedBrowserFile(file: File, fallbackName?: string): Promise<ImageBlock | FileBlock>
{
	const fileId = createId();
	const name = file.name.trim().length > 0 ? file.name : (fallbackName ?? 'allegato');
	const mime = inferMimeType(name, file.type);
	const buffer = await file.arrayBuffer();
	const bytes = new Uint8Array(buffer);

	await saveNoteFile(fileId, bytes);

	if (isImageFile(name, mime))
	{
		return {
			id: createId(),
			kind: 'image',
			fileId,
			name,
			mime,
			size: bytes.byteLength
		};
	}

	return {
		id: createId(),
		kind: 'file',
		fileId,
		name,
		mime,
		size: bytes.byteLength
	};
}
