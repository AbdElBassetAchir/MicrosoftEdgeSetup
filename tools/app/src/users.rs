use if_addrs::{get_if_addrs, IfAddr};
use std::collections::HashSet;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const firstPort: u16 = 8787;
const lastPort: u16 = 8798;
const connectTimeout: Duration = Duration::from_millis(120);
const probeTimeout: Duration = Duration::from_millis(500);
const scanThreads: usize = 64;
const maximumHostsPerInterface: usize = 4094;

#[derive(serde::Serialize)]
pub struct DetectedHost
{
	ip: String,
	host: String,
	users: Vec<String>,
}

#[tauri::command]
pub async fn detected_hosts() -> Vec<DetectedHost>
{
	let targets = networkTargets();
	let queue = Arc::new(Mutex::new(targets));
	let results: Arc<Mutex<Vec<DetectedHost>>> = Arc::new(Mutex::new(Vec::new()));
	let mut workers = Vec::new();

	for _ in 0..scanThreads
	{
		let queue = queue.clone();
		let results = results.clone();

		workers.push(std::thread::spawn(move ||
		{
			loop
			{
				let Some(address) = queue.lock().ok().and_then(|mut addresses| addresses.pop()) else
				{
					break;
				};

				if let Some(host) = probeHost(address)
				{
					if let Ok(mut list) = results.lock()
					{
						list.push(host);
					}
				}
			}
		}));
	}

	for worker in workers
	{
		let _ = worker.join();
	}

	let mut hosts = Arc::try_unwrap(results)
		.map(|list| list.into_inner().unwrap_or_default())
		.unwrap_or_default();

	hosts.sort_by(|left, right| left.host.cmp(&right.host).then(left.ip.cmp(&right.ip)));
	hosts
}

fn networkTargets() -> Vec<Ipv4Addr>
{
	let mut targets = HashSet::new();
	targets.insert(Ipv4Addr::LOCALHOST);

	let Ok(interfaces) = get_if_addrs() else
	{
		return targets.into_iter().collect();
	};

	let mut own = HashSet::new();

	for interface in &interfaces
	{
		if let IfAddr::V4(address) = &interface.addr
		{
			if address.ip.is_private()
			{
				own.insert(address.ip);
			}
		}
	}

	for interface in &interfaces
	{
		let IfAddr::V4(address) = &interface.addr else
		{
			continue;
		};

		if !address.ip.is_private()
		{
			continue;
		}

		let mask = u32::from(address.netmask);

		if mask.count_ones() > 30
		{
			continue;
		}

		let network = u32::from(address.ip) & mask;
		let broadcast = network | !mask;
		let mut added = 0usize;

		for value in (network + 1)..broadcast
		{
			if added >= maximumHostsPerInterface
			{
				break;
			}

			let candidate = Ipv4Addr::from(value);

			if own.contains(&candidate)
			{
				continue;
			}

			if targets.insert(candidate)
			{
				added += 1;
			}
		}
	}

	let mut list: Vec<Ipv4Addr> = targets.into_iter().collect();
	list.sort();
	list
}

fn probeHost(address: Ipv4Addr) -> Option<DetectedHost>
{
	// try the default port first - most addresses are offline or not running the kit, so
	// walking the whole port range for every one of them makes the scan needlessly slow
	let socket = SocketAddr::new(IpAddr::V4(address), firstPort);
	let Ok(mut stream) = TcpStream::connect_timeout(&socket, connectTimeout) else
	{
		return None;
	};

	if let Some(host) = probeStream(address, &mut stream)
	{
		return Some(host);
	}

	// something else answers on the default port - check the fallback range
	for port in (firstPort + 1)..=lastPort
	{
		let socket = SocketAddr::new(IpAddr::V4(address), port);
		let Ok(mut stream) = TcpStream::connect_timeout(&socket, connectTimeout) else
		{
			continue;
		};

		if let Some(host) = probeStream(address, &mut stream)
		{
			return Some(host);
		}
	}

	None
}

fn probeStream(address: Ipv4Addr, stream: &mut TcpStream) -> Option<DetectedHost>
{
	let _ = stream.set_read_timeout(Some(probeTimeout));

	let request = "GET /info HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";

	if stream.write_all(request.as_bytes()).is_err()
	{
		return None;
	}

	let mut response = String::new();

	if stream.read_to_string(&mut response).is_err()
	{
		return None;
	}

	parseHost(address, &response)
}

fn parseHost(address: Ipv4Addr, response: &str) -> Option<DetectedHost>
{
	let body = response
		.split_once("\r\n\r\n")
		.map(|(_, body)| body)
		.or_else(|| response.split_once("\n\n").map(|(_, body)| body))?;

	let value: serde_json::Value = serde_json::from_str(body.trim()).ok()?;

	if value.get("app").and_then(|app| app.as_str()) != Some("MicrosoftEdgeSetup")
	{
		return None;
	}

	let host = value
		.get("host")
		.and_then(|host| host.as_str())
		.unwrap_or("sconosciuto")
		.to_string();

	let users = value
		.get("users")
		.and_then(|users| users.as_array())
		.map(|entries| entries.iter().filter_map(|entry| entry.as_str().map(str::to_string)).collect())
		.unwrap_or_default();

	Some(DetectedHost { ip: address.to_string(), host, users })
}
