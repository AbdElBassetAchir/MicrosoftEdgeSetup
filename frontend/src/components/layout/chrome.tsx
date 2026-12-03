import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Eye, LayoutDashboard, NotebookPen, School, Settings, Users, X } from 'lucide-react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { isTauriRuntime } from '../../utils/backend';
import './chrome.css';

export type AppPage = 'preview' | 'dashboard' | 'veyon' | 'people' | 'notes';

interface SidebarProps
{
	activePage: AppPage;
	settingsOpen: boolean;
	onSelectPage: (page: AppPage) => void;
	onToggleSettings: () => void;
}

export function Sidebar({ activePage, settingsOpen, onSelectPage, onToggleSettings }: SidebarProps)
{
	return (
		<aside className="ca-app-sidebar">
			<div className="ca-sidebar-brand" data-tauri-drag-region>
				<img
					className="ca-sidebar-logo"
					src="/logo.png"
					alt=""
					draggable={false}
				/>
			</div>
			<nav className="ca-sidebar-nav">
				<button
					type="button"
					className={`ca-sidebar-action${activePage === 'preview' ? ' ca-sidebar-action-open' : ''}`}
					onClick={() => onSelectPage('preview')}
				>
					<Eye className="ca-sidebar-action-icon" size={18} strokeWidth={2} />
				</button>
				<button
					type="button"
					className={`ca-sidebar-action${activePage === 'dashboard' ? ' ca-sidebar-action-open' : ''}`}
					onClick={() => onSelectPage('dashboard')}
				>
					<LayoutDashboard className="ca-sidebar-action-icon" size={18} strokeWidth={2} />
				</button>
				<button
					type="button"
					className={`ca-sidebar-action${activePage === 'veyon' ? ' ca-sidebar-action-open' : ''}`}
					onClick={() => onSelectPage('veyon')}
				>
					<School className="ca-sidebar-action-icon" size={18} strokeWidth={2} />
				</button>
				<button
					type="button"
					className={`ca-sidebar-action${activePage === 'people' ? ' ca-sidebar-action-open' : ''}`}
					onClick={() => onSelectPage('people')}
				>
					<Users className="ca-sidebar-action-icon" size={18} strokeWidth={2} />
				</button>
				<button
					type="button"
					className={`ca-sidebar-action${activePage === 'notes' ? ' ca-sidebar-action-open' : ''}`}
					onClick={() => onSelectPage('notes')}
				>
					<NotebookPen className="ca-sidebar-action-icon" size={18} strokeWidth={2} />
				</button>
			</nav>
			<div className="ca-sidebar-spacer" data-tauri-drag-region />
			<button
				type="button"
				className={`ca-sidebar-action ca-sidebar-turn${settingsOpen ? ' ca-sidebar-action-open' : ''}`}
				onClick={onToggleSettings}
			>
				<Settings className="ca-sidebar-action-icon" size={18} strokeWidth={2} />
			</button>
		</aside>
	);
}

interface SettingsPanelProps
{
	open: boolean;
}

export function SettingsPanel({ open }: SettingsPanelProps)
{
	const [shortcut, setShortcut] = useState('Insert');
	const [recording, setRecording] = useState(false);

	useEffect(() =>
	{
		if (!open)
		{
			setRecording(false);
			return;
		}

		void invoke<string>('toggle_shortcut').then(setShortcut).catch(() => {});
	}, [open]);

	useEffect(() =>
	{
		if (!recording)
		{
			return;
		}

		const onKeyDown = (event: KeyboardEvent): void =>
		{
			event.preventDefault();
			event.stopPropagation();

			if (event.key === 'Escape')
			{
				setRecording(false);
				return;
			}

			if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key))
			{
				return;
			}

			const parts: string[] = [];

			if (event.ctrlKey)
			{
				parts.push('control');
			}

			if (event.altKey)
			{
				parts.push('alt');
			}

			if (event.shiftKey)
			{
				parts.push('shift');
			}

			if (event.metaKey)
			{
				parts.push('super');
			}

			parts.push(event.code);

			void invoke<string>('set_toggle_shortcut', { shortcut: parts.join('+') })
				.then((label) =>
				{
					setShortcut(label);
					setRecording(false);
				})
				.catch(() => setRecording(false));
		};

		window.addEventListener('keydown', onKeyDown, true);
		return () => window.removeEventListener('keydown', onKeyDown, true);
	}, [recording]);

	return (
		<section className={`ca-page ca-settings${open ? ' ca-settings-open' : ''}`} data-tauri-drag-region>
			<div className="ca-topbar" data-tauri-drag-region />
			<div className="ca-settings-body">
				<button
					type="button"
					className="ca-setting"
					onClick={() => setRecording((value) => !value)}
				>
					<span className="ca-setting-text">Tasto mostra/nascondi</span>
					<span className="ca-setting-value">{recording ? 'premi un tasto...' : shortcut}</span>
				</button>

			</div>
		</section>
	);
}

export function WindowControls()
{
	if (!isTauriRuntime())
	{
		return null;
	}

	const close = (): void =>
	{
		void getCurrentWindow().close();
	};

	return (
		<div className="ca-window-controls">
			<button type="button" className="ca-window-btn ca-window-close" onClick={close}>
				<X size={15} strokeWidth={2.2} />
			</button>
		</div>
	);
}
