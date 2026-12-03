import { invoke } from '@tauri-apps/api/core';

let backendBase = '';

export function isTauriRuntime(): boolean
{
	return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

export async function resolveBackendBase(): Promise<string>
{
	if (!isTauriRuntime())
	{
		return '';
	}

	try
	{
		const url = await invoke<string>('backend_url');
		return url.length > 0 ? url : 'http://127.0.0.1:8787';
	}
	catch
	{
		return 'http://127.0.0.1:8787';
	}
}

export function setBackendBase(base: string): void
{
	backendBase = base;
}

export function apiUrl(path: string): string
{
	return `${backendBase}${path}`;
}

export async function ensureBackend(): Promise<string>
{
	if (!isTauriRuntime())
	{
		return '';
	}

	try
	{
		const url = await invoke<string>('ensure_backend');
		if (url.length > 0)
		{
			backendBase = url;
		}
		return url;
	}
	catch
	{
		return '';
	}
}
