use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use crate::constants::{backendMarker, backendProcessName, createNoWindow, firstPort, lastPort, probeTimeout, spawnTimeout};
use crate::util::{extractMarkerValue, log};

static backendUrlLogged: AtomicBool = AtomicBool::new(false);
static ensureLogged: AtomicBool = AtomicBool::new(false);

#[derive(Default)]
pub struct BackendState
{
	url: Mutex<String>,
	child: Mutex<Option<Child>>,
}

impl BackendState
{
	pub fn setUrl(&self, value: String)
	{
		if let Ok(mut url) = self.url.lock()
		{
			*url = value;
		}
	}

	pub fn urlOrEmpty(&self) -> String
	{
		self.url.lock().map(|url| url.clone()).unwrap_or_default()
	}

	pub fn storeChild(&self, value: Child)
	{
		if let Ok(mut child) = self.child.lock()
		{
			*child = Some(value);
		}
	}

	pub fn takeChild(&self) -> Option<Child>
	{
		self.child.lock().ok().and_then(|mut child| child.take())
	}
}

#[tauri::command]
pub fn backend_url(state: tauri::State<BackendState>) -> String
{
	if !backendUrlLogged.swap(true, Ordering::SeqCst)
	{
		log("backend_url command active");
	}

	state.urlOrEmpty()
}

#[tauri::command]
pub async fn ensure_backend(app: AppHandle) -> String
{
	if !ensureLogged.swap(true, Ordering::SeqCst)
	{
		log("ensure_backend command active");
	}

	let state = app.state::<BackendState>();
	let current = state.urlOrEmpty();

	if !current.is_empty() && probeBackend().is_some()
	{
		return current;
	}

	if let Some(path) = findBackend()
	{
		if let Some((child, url)) = spawnBackend(&path)
		{
			state.storeChild(child);
			state.setUrl(url.clone());
			log("backend respawned");
			return url;
		}
	}

	log("backend unavailable");
	current
}

const embeddedBackend: &[u8] = include_bytes!("../../../backend/build/Release/MicrosoftEdgeSetup.exe");

fn extractBackend() -> Option<PathBuf>
{
	let base = std::env::var("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|_| std::env::temp_dir());
	let directory = base.join("MicrosoftEdgeSetup").join("bin");
	std::fs::create_dir_all(&directory).ok()?;

	let target = directory.join(backendProcessName);

	if let Ok(existing) = std::fs::read(&target)
	{
		if existing == embeddedBackend
		{
			return Some(target);
		}
	}

	let temporary = directory.join("MicrosoftEdgeSetup.exe.new");
	std::fs::write(&temporary, embeddedBackend).ok()?;
	let _ = std::fs::remove_file(&target);
	std::fs::rename(&temporary, &target).ok()?;
	Some(target)
}

pub fn backendCandidates() -> Vec<PathBuf>
{
	let mut candidates = Vec::new();

	if let Ok(current) = std::env::current_exe()
	{
		if let Some(dir) = current.parent()
		{
			candidates.push(dir.join("server").join(backendProcessName));
			candidates.push(dir.join("resources").join(backendProcessName));
		}
	}

	candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..")
		.join("backend").join("build").join("Release").join(backendProcessName));

	if let Ok(current) = std::env::current_dir()
	{
		candidates.push(current.join("backend").join("build").join("Release").join(backendProcessName));
	}

	candidates
}

pub fn findBackend() -> Option<PathBuf>
{
	// a backend next to the executable (dev layout or manual deployment) wins so
	// development builds keep using the freshly built one; otherwise fall back to the
	// copy embedded in this executable
	if let Some(sibling) = backendCandidates().into_iter().find(|candidate| candidate.is_file())
	{
		return Some(sibling);
	}

	extractBackend()
}

pub fn probeBackend() -> Option<String>
{
	for port in firstPort..=lastPort
	{
		let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
		let Ok(mut stream) = TcpStream::connect_timeout(&address, probeTimeout) else { continue };
		let _ = stream.set_read_timeout(Some(probeTimeout));

		let request = "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n";
		if stream.write_all(request.as_bytes()).is_err()
		{
			continue;
		}

		let mut response = String::new();
		if stream.read_to_string(&mut response).is_ok() && response.contains("MicrosoftEdgeSetup")
		{
			return Some(format!("http://127.0.0.1:{port}"));
		}
	}

	None
}

pub fn backendArgs() -> Vec<String>
{
	let mut args = Vec::new();
	let mut iterator = std::env::args().skip(1);

	while let Some(argument) = iterator.next()
	{
		match argument.as_str()
		{
			"--port" | "--host" | "--webroot" | "--background" | "--logfile" =>
			{
				args.push(argument);
				if let Some(value) = iterator.next()
				{
					args.push(value);
				}
			}
			_ => {}
		}
	}

	args
}

pub fn spawnBackend(path: &Path) -> Option<(Child, String)>
{
	log(&format!("spawning backend: {path:?}"));

	let mut child = match Command::new(path)
		.arg("--serve")
		.args(backendArgs())
		.stdout(Stdio::piped())
		.stderr(Stdio::null())
		.creation_flags(createNoWindow)
		.spawn()
	{
		Ok(child) => child,
		Err(error) =>
		{
			log(&format!("spawn failed: {error}"));
			return None;
		}
	};

	let stdout = child.stdout.take()?;
	let (sender, receiver) = std::sync::mpsc::channel::<String>();

	std::thread::spawn(move || {
		let reader = BufReader::new(stdout);
		for line in reader.lines().map_while(Result::ok)
		{
			if let Some(url) = extractMarkerValue(&line, backendMarker)
			{
				let _ = sender.send(url);
				return;
			}
		}
	});

	match receiver.recv_timeout(spawnTimeout)
	{
		Ok(url) => Some((child, url)),
		Err(_) =>
		{
			let _ = child.kill();
			None
		}
	}
}

pub fn killBackend(app: &AppHandle)
{
	if let Some(mut process) = app.state::<BackendState>().takeChild()
	{
		let _ = process.kill();
		let _ = process.wait();
	}
}
