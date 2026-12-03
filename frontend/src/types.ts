export type Phase = 'idle' | 'running' | 'stopped';
export type CaptureMode = 'dxgi' | 'gdi' | 'idle';

export interface EventBase
{
	type: string;
	ts: number;
}

export interface StatusEvent extends EventBase
{
	type: 'status';
	phase: Phase;
	fps: number;
	frames: number;
	frame: number;
	uptimeSec: number;
	windowsBuild: number;
	captureActive: boolean;
	captureMode: CaptureMode;
	elevated: boolean;
}

export interface FrameEvent extends EventBase
{
	type: 'frame';
	frame: number;
}

export interface ErrorEvent extends EventBase
{
	type: 'error';
	message: string;
}

export interface WarningEvent extends EventBase
{
	type: 'warning';
	message: string;
}

export type KitEvent = StatusEvent | FrameEvent | ErrorEvent | WarningEvent;

export interface TextBlock
{
	id: string;
	kind: 'text';
	text: string;
}

export interface ImageBlock
{
	id: string;
	kind: 'image';
	fileId: string;
	name: string;
	mime: string;
	size: number;
	caption?: string;
	width?: number;
}

export interface FileBlock
{
	id: string;
	kind: 'file';
	fileId: string;
	name: string;
	mime: string;
	size: number;
}

export type NoteBlock = TextBlock | ImageBlock | FileBlock;

export interface NoteEntry
{
	id: string;
	title: string;
	blocks: NoteBlock[];
	createdAt: number;
	updatedAt: number;
}

export interface EmbeddedResource
{
	name: string;
	size: number;
	text: string | null;
}
