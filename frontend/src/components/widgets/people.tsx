import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

interface DetectedHost
{
	ip: string;
	host: string;
	users: string[];
}

export function PeoplePage()
{
	const [hosts, setHosts] = useState<DetectedHost[]>(() =>
	{
		try
		{
			const cached = window.localStorage.getItem('captureAuditKit.hosts');
			return cached ? JSON.parse(cached) as DetectedHost[] : [];
		}
		catch
		{
			return [];
		}
	});

	useEffect(() =>
	{
		let active = true;

		const scan = (): void =>
		{
			void invoke<DetectedHost[]>('detected_hosts')
				.then((found) =>
				{
					if (active && found.length > 0)
					{
						setHosts(found);
						window.localStorage.setItem('captureAuditKit.hosts', JSON.stringify(found));
					}
				})
				.catch(() => {});
		};

		scan();
		const timer = window.setInterval(scan, 15000);

		return () =>
		{
			active = false;
			window.clearInterval(timer);
		};
	}, []);

	return (
		<section className="ca-page" data-tauri-drag-region>
			<div className="ca-topbar" data-tauri-drag-region />
			<ul className="ca-user-list">
				{hosts.map((host) => (
					<li className="ca-user" key={host.ip}>
						<span className="ca-user-name">{host.host}</span>
						<span className="ca-user-meta">{host.ip}</span>
						{host.users.map((user) => <span className="ca-user-meta" key={user}>{user}</span>)}
					</li>
				))}
			</ul>
		</section>
	);
}
