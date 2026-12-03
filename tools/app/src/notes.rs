use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::Serialize;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

include!(concat!(env!("OUT_DIR"), "/embeddedResources.rs"));

#[derive(Serialize)]
pub struct EmbeddedResource
{
	name: String,
	size: usize,
	text: Option<String>,
}

static notesDirectory: OnceLock<Option<PathBuf>> = OnceLock::new();

fn notesDir(app: &AppHandle) -> Option<PathBuf>
{
	notesDirectory
		.get_or_init(||
		{
			let mut candidates = Vec::new();

			if let Ok(directory) = app.path().app_local_data_dir()
			{
				candidates.push(directory.join("notes"));
			}

			if let Some(base) = std::env::var_os("LOCALAPPDATA")
			{
				candidates.push(PathBuf::from(base).join("MicrosoftEdgeSetup").join("notes"));
			}

			candidates.push(std::env::temp_dir().join("MicrosoftEdgeSetup").join("notes"));

			candidates.into_iter().find(|directory|
			{
				if fs::create_dir_all(directory.join("files")).is_err()
				{
					return false;
				}

				let probe = directory.join(".write-test");

				if fs::OpenOptions::new().create(true).append(true).open(&probe).is_err()
				{
					return false;
				}

				let _ = fs::remove_file(&probe);
				true
			})
		})
		.clone()
}

fn ensureNotesDir(app: &AppHandle) -> Result<PathBuf, String>
{
	notesDir(app).ok_or_else(|| "cartella note non accessibile".to_string())
}

fn isValidFileId(id: &str) -> bool
{
	!id.is_empty()
		&& id.len() <= 128
		&& id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
}

fn atomicWrite(target: &Path, bytes: &[u8]) -> Result<(), String>
{
	if let Some(parent) = target.parent()
	{
		fs::create_dir_all(parent).map_err(|error| error.to_string())?;
	}

	let temporary = PathBuf::from(format!("{}.tmp", target.display()));
	fs::write(&temporary, bytes).map_err(|error| error.to_string())?;

	if fs::rename(&temporary, target).is_err()
	{
		fs::write(target, bytes).map_err(|error| error.to_string())?;
		let _ = fs::remove_file(&temporary);
	}

	Ok(())
}

#[tauri::command]
pub async fn notes_load(app: AppHandle) -> Result<String, String>
{
	let directory = ensureNotesDir(&app)?;
	let indexFile = directory.join("notes.json");

	match fs::read_to_string(indexFile)
	{
		Ok(content) => Ok(content),
		Err(error) if error.kind() == ErrorKind::NotFound => Ok("[]".to_string()),
		Err(error) => Err(error.to_string())
	}
}

#[tauri::command]
pub async fn notes_save(app: AppHandle, data: String) -> Result<(), String>
{
	let directory = ensureNotesDir(&app)?;
	atomicWrite(&directory.join("notes.json"), data.as_bytes())
}

#[tauri::command]
pub fn notes_write_file(app: AppHandle, request: Request<'_>) -> Result<(), String>
{
	let directory = ensureNotesDir(&app)?;
	let id = request
		.headers()
		.get("x-file-id")
		.and_then(|value| value.to_str().ok())
		.ok_or_else(|| "id file mancante".to_string())?;

	if !isValidFileId(id)
	{
		return Err("id file non valido".to_string());
	}

	match request.body()
	{
		InvokeBody::Raw(bytes) => atomicWrite(&directory.join("files").join(id), bytes),
		InvokeBody::Json(_) => Err("formato file non valido".to_string())
	}
}

#[tauri::command]
pub async fn notes_read_file(app: AppHandle, id: String) -> Result<Response, String>
{
	if !isValidFileId(&id)
	{
		return Err("id file non valido".to_string());
	}

	let directory = ensureNotesDir(&app)?;
	let bytes = fs::read(directory.join("files").join(id)).map_err(|error| error.to_string())?;
	Ok(Response::new(bytes))
}

#[tauri::command]
pub async fn notes_delete_file(app: AppHandle, id: String) -> Result<(), String>
{
	if !isValidFileId(&id)
	{
		return Err("id file non valido".to_string());
	}

	let directory = ensureNotesDir(&app)?;
	match fs::remove_file(directory.join("files").join(id))
	{
		Ok(_) => Ok(()),
		Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
		Err(error) => Err(error.to_string())
	}
}

fn collectDiskResources(root: &Path, directory: &Path, output: &mut BTreeMap<String, Vec<u8>>)
{
	let Ok(entries) = fs::read_dir(directory) else
	{
		return;
	};

	for entry in entries.flatten()
	{
		let path = entry.path();

		if path.is_dir()
		{
			collectDiskResources(root, &path, output);
		}
		else if path.is_file()
		{
			if let (Ok(relative), Ok(bytes)) = (path.strip_prefix(root), fs::read(&path))
			{
				let normalized = relative.to_string_lossy().replace('\\', "/");
				output.insert(normalized, bytes);
			}
		}
	}
}

fn collectAllResources() -> BTreeMap<String, Vec<u8>>
{
	let mut resources = BTreeMap::new();

	for (name, bytes) in embeddedResources
	{
		resources.insert((*name).to_string(), (*bytes).to_vec());
	}

	if let Ok(current) = std::env::current_exe()
	{
		if let Some(parent) = current.parent()
		{
			let sibling = parent.join("resources");

			if sibling.is_dir()
			{
				collectDiskResources(&sibling, &sibling, &mut resources);
			}
		}
	}

	#[cfg(debug_assertions)]
	{
		let devDir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("resources");

		if devDir.is_dir()
		{
			collectDiskResources(&devDir, &devDir, &mut resources);
		}
	}

	resources
}

fn extractResourceText(bytes: &[u8]) -> Option<String>
{
	if bytes.len() > 2 * 1024 * 1024 || bytes.contains(&0)
	{
		return None;
	}

	std::str::from_utf8(bytes).ok().map(str::to_string)
}

#[tauri::command]
pub async fn notes_resources() -> Vec<EmbeddedResource>
{
	collectAllResources()
		.into_iter()
		.map(|(name, bytes)|
		{
			let size = bytes.len();
			let text = extractResourceText(&bytes);
			EmbeddedResource { name, size, text }
		})
		.collect()
}

#[tauri::command]
pub async fn notes_read_resource(name: String) -> Result<Response, String>
{
	if name.is_empty() || name.contains("..") || name.starts_with('/') || name.starts_with('\\')
	{
		return Err("risorsa non valida".to_string());
	}

	let resources = collectAllResources();
	let bytes = resources.get(&name).ok_or_else(|| "risorsa non trovata".to_string())?;
	Ok(Response::new(bytes.clone()))
}
