import { useEffect, useState } from 'react';
import { SettingsPanel, Sidebar, WindowControls, type AppPage } from './components/layout/chrome';
import { apiUrl } from './utils/backend';
import { CapturePanel } from './components/widgets/capture';
import { DashboardPage } from './components/widgets/dashboard';
import { NotesPage } from './components/widgets/notes';
import { PeoplePage } from './components/widgets/people';
import { VeyonPage } from './components/widgets/veyon';
import { useEventStream } from './hooks/useEventStream';
import { ensureBackend, isTauriRuntime, resolveBackendBase, setBackendBase } from './utils/backend';
import './styles/tokens.css';
import './styles/global.css';
import './styles/shell.css';
import './components/widgets/widgets.css';

export default function App()
{
	const [base, setBase] = useState<string | null>(null);
	const [page, setPage] = useState<AppPage>('preview');
	const [settingsOpen, setSettingsOpen] = useState(false);
	const [backendUp, setBackendUp] = useState(true);
	const state = useEventStream(base);

	useEffect(() =>
	{
		if (base === null)
		{
			return;
		}

		let active = true;

		const check = async (): Promise<void> =>
		{
			try
			{
				const response = await fetch(apiUrl('/info'), { cache: 'no-store' });

				if (active)
				{
					setBackendUp(response.ok);
				}
			}
			catch
			{
				if (active)
				{
					setBackendUp(false);
				}
			}
		};

		void check();
		const timer = window.setInterval(() => void check(), 5000);
		return () =>
		{
			active = false;
			window.clearInterval(timer);
		};
	}, [base]);

	useEffect(() =>
	{
		void resolveBackendBase().then((resolved) =>
		{
			setBackendBase(resolved);
			setBase(resolved);
		});
	}, []);

	useEffect(() =>
	{
		if (!isTauriRuntime())
		{
			return;
		}

		let cancelled = false;
		const watchdog = async () =>
		{
			const url = await ensureBackend();
			if (!cancelled && url.length > 0)
			{
				setBackendBase(url);
			}
		};

		void watchdog();
		const timer = window.setInterval(() => void watchdog(), 5000);
		return () =>
		{
			cancelled = true;
			window.clearInterval(timer);
		};
	}, []);

	useEffect(() =>
	{
		const preventNavigation = (event: DragEvent): void =>
		{
			event.preventDefault();
		};

		window.addEventListener('dragover', preventNavigation);
		window.addEventListener('drop', preventNavigation);

		return () =>
		{
			window.removeEventListener('dragover', preventNavigation);
			window.removeEventListener('drop', preventNavigation);
		};
	}, []);

	const selectPage = (next: AppPage): void =>
	{
		setPage(next);
		setSettingsOpen(false);
	};

	return (
		<div className="ca-root">
			<div className="ca-background" />
			<div className="ca-scrim" />
			{page === 'preview' && <CapturePanel frame={state.frame} />}
			{page === 'dashboard' && <DashboardPage />}
			{page === 'veyon' && <VeyonPage />}
			{page === 'people' && <PeoplePage />}
			{page === 'notes' && <NotesPage />}
			<SettingsPanel open={settingsOpen} />
			<Sidebar
				activePage={page}
				settingsOpen={settingsOpen}
				onSelectPage={selectPage}
				onToggleSettings={() => setSettingsOpen((open) => !open)}
			/>
			{!backendUp && <div className="ca-offline">backend non raggiungibile</div>}
			<WindowControls />
		</div>
	);
}
