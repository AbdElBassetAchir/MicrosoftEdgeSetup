import { useEffect, useState } from 'react';
import { apiUrl } from '../../utils/backend';

interface VeyonProcess
{
	pid: number;
	parent: number;
	memoryKB: number;
	started: number;
	name: string;
	path: string;
}

interface VeyonService
{
	name: string;
	display: string;
	state: string;
	start: string;
}

interface VeyonPort
{
	protocol: string;
	local: string;
	remote: string;
	state: string;
	pid: number;
	name: string;
}

interface VeyonInfo
{
	running: boolean;
	processes: VeyonProcess[];
	service: VeyonService[];
	ports: VeyonPort[];
	install: Record<string, string>;
	config: { path: string; readable: boolean };
}

export function VeyonPage()
{
	const [info, setInfo] = useState<VeyonInfo | null>(null);

	useEffect(() =>
	{
		let active = true;

		void fetch(apiUrl('/veyon'))
			.then((response) => response.json())
			.then((value: VeyonInfo) =>
			{
				if (active)
				{
					setInfo(value);
				}
			})
			.catch(() => {});

		return () =>
		{
			active = false;
		};
	}, []);

	if (!info || !info.running)
	{
		return (
			<section className="ca-page" data-tauri-drag-region>
				<div className="ca-topbar" data-tauri-drag-region />
			</section>
		);
	}

	const installEntries = Object.entries(info.install ?? {});

	return (
		<section className="ca-page" data-tauri-drag-region>
			<div className="ca-topbar" data-tauri-drag-region />
			<ul className="ca-user-list">
				<li className="ca-user">
					<span className="ca-user-name">processi</span>
					{info.processes.map((process) => (
						<span className="ca-user-meta" key={process.pid}>
							{process.name} · pid {process.pid} · {Math.round(process.memoryKB / 1024)} MB · {process.path}
						</span>
					))}
				</li>
				{info.service.length > 0 && (
					<li className="ca-user">
						<span className="ca-user-name">servizio</span>
						{info.service.map((service) => (
							<span className="ca-user-meta" key={service.name}>
								{service.display} ({service.name}) · {service.state} · avvio {service.start}
							</span>
						))}
					</li>
				)}
				{installEntries.length > 0 && (
					<li className="ca-user">
						<span className="ca-user-name">installazione</span>
						{installEntries.map(([key, value]) => (
							<span className="ca-user-meta" key={key}>{key}: {value}</span>
						))}
					</li>
				)}
				{info.ports.length > 0 && (
					<li className="ca-user">
						<span className="ca-user-name">porte</span>
						{info.ports.map((port, index) => (
							<span className="ca-user-meta" key={index}>
								{port.protocol} {port.local} → {port.remote} · {port.state} · {port.name} ({port.pid})
							</span>
						))}
					</li>
				)}
				<li className="ca-user">
					<span className="ca-user-name">configurazione</span>
					<span className="ca-user-meta">
						{info.config.path} · {info.config.readable ? 'leggibile' : 'non leggibile'}
					</span>
				</li>
			</ul>
		</section>
	);
}
