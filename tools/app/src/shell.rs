use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut};
use tauri_plugin_store::StoreExt;
use windows_sys::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};
use windows_sys::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE};
use crate::util::log;

static excluded: AtomicBool = AtomicBool::new(false);
static toggleShortcut: Mutex<Option<Shortcut>> = Mutex::new(None);
static settingsPath: OnceLock<Option<std::path::PathBuf>> = OnceLock::new();

pub fn restoreToggleShortcut(app: &AppHandle)
{
	if let Some(path) = settingsFile(app)
	{
		log(&format!("settings file: {}", path.display()));
	}

	let name = storedToggleShortcut(app).unwrap_or_else(|| "Insert".to_string());

	match applyToggleShortcut(app, &name)
	{
		Ok(label) => log(&format!("hotkey {label} registered - toggles the window")),
		Err(error) => log(&format!("hotkey registration failed: {error}"))
	}
}

fn settingsFile(app: &AppHandle) -> Option<std::path::PathBuf>
{
	settingsPath
		.get_or_init(||
		{
			let mut directories = Vec::new();

			if let Ok(directory) = app.path().app_config_dir()
			{
				directories.push(directory);
			}

			if let Ok(directory) = app.path().app_local_data_dir()
			{
				directories.push(directory);
			}

			if let Some(base) = std::env::var_os("LOCALAPPDATA")
			{
				directories.push(std::path::PathBuf::from(base).join("MicrosoftEdgeSetup"));
			}

			directories.push(std::env::temp_dir().join("MicrosoftEdgeSetup"));

			directories.into_iter().find(|directory|
			{
				if std::fs::create_dir_all(directory).is_err()
				{
					return false;
				}

				let probe = directory.join(".write-test");

				if std::fs::OpenOptions::new().create(true).append(true).open(&probe).is_err()
				{
					return false;
				}

				let _ = std::fs::remove_file(&probe);
				true
			})
			.map(|directory| directory.join("settings.json"))
		})
		.clone()
}

fn settingsStore(app: &AppHandle) -> Option<std::sync::Arc<tauri_plugin_store::Store<tauri::Wry>>>
{
	let file = settingsFile(app)?;
	app.store(&file).ok()
}

fn storedToggleShortcut(app: &AppHandle) -> Option<String>
{
	let store = settingsStore(app)?;
	store.get("toggle_shortcut").and_then(|value| value.as_str().map(str::to_string))
}

fn persistToggleShortcut(app: &AppHandle, name: &str)
{
	if let Some(store) = settingsStore(app)
	{
		store.set("toggle_shortcut", serde_json::json!(name));
		let _ = store.save();
	}
}

fn applyToggleShortcut(app: &AppHandle, name: &str) -> Result<String, String>
{
	let shortcut: Shortcut = name.parse().map_err(|_| format!("tasto non valido: {name}"))?;
	let manager = app.global_shortcut();
	let mut current = toggleShortcut.lock().map_err(|_| "stato del tasto non disponibile".to_string())?;

	if current.as_ref() == Some(&shortcut)
	{
		return Ok(shortcut.into_string());
	}

	manager.register(shortcut).map_err(|error| error.to_string())?;

	if let Some(previous) = current.replace(shortcut)
	{
		let _ = manager.unregister(previous);
	}

	Ok(shortcut.into_string())
}

pub fn excludeFromCapture(window: &tauri::WebviewWindow) -> bool
{
	let Ok(hwnd) = window.hwnd() else
	{
		return false;
	};

	let applied = unsafe { SetWindowDisplayAffinity(hwnd.0, WDA_EXCLUDEFROMCAPTURE) } != 0;

	if applied && !excluded.swap(true, Ordering::SeqCst)
	{
		log("window excluded from capture");
	}

	if !applied && excluded.swap(false, Ordering::SeqCst)
	{
		log("window capture exclusion lost");
	}

	applied
}

pub fn disableTransitions(window: &tauri::WebviewWindow)
{
	let Ok(hwnd) = window.hwnd() else
	{
		return;
	};

	let disabled: i32 = 1;
	let result = unsafe
	{
		DwmSetWindowAttribute(hwnd.0, DWMWA_TRANSITIONS_FORCEDISABLED as u32, &disabled as *const i32 as *const core::ffi::c_void,
			std::mem::size_of::<i32>() as u32)
	};

	if result != 0
	{
		log(&format!("window transitions could not be disabled (0x{result:08X})"));
	}
	else
	{
		log("window transitions disabled");
	}
}

pub fn applyIcon(app: &AppHandle, path: &std::path::Path)
{
	let Ok(bytes) = std::fs::read(path) else
	{
		log("icon file could not be read");
		return;
	};

	let Ok(image) = tauri::image::Image::from_bytes(&bytes) else
	{
		log("icon file could not be decoded");
		return;
	};

	if let Some(window) = app.get_webview_window("main")
	{
		let _ = window.set_icon(image);
		log("window icon applied");
	}
}

pub fn showMainWindow(app: &AppHandle)
{
	if let Some(window) = app.get_webview_window("main")
	{
		// re-arm the exclusion while the window is still hidden, so it never becomes
		// visible in capture - not even for a frame - on the way back up
		if !window.is_visible().unwrap_or(false)
		{
			reapplyCaptureExclusion(&window);
		}

		let _ = window.show();
		let _ = window.unminimize();
		let _ = window.set_focus();
	}
}

fn reapplyCaptureExclusion(window: &tauri::WebviewWindow)
{
	// a hide/show cycle leaves DWM treating the exclusion as WDA_MONITOR, which shows up
	// as a black rectangle in capture software; clearing the affinity first forces DWM to
	// re-evaluate it, so the window is removed from the capture instead
	if let Ok(hwnd) = window.hwnd()
	{
		unsafe
		{
			SetWindowDisplayAffinity(hwnd.0, WDA_NONE);
		}
	}

	excludeFromCapture(window);
}

#[tauri::command]
pub fn toggle_shortcut() -> String
{
	toggleShortcut
		.lock()
		.ok()
		.and_then(|current| current.map(Shortcut::into_string))
		.unwrap_or_else(|| "Insert".to_string())
}

#[tauri::command]
pub fn set_toggle_shortcut(app: AppHandle, shortcut: String) -> Result<String, String>
{
	let label = applyToggleShortcut(&app, &shortcut)?;
	persistToggleShortcut(&app, &label);
	Ok(label)
}

pub fn toggleMainWindow(app: &AppHandle)
{
	if let Some(window) = app.get_webview_window("main")
	{
		if window.is_visible().unwrap_or(false)
		{
			let _ = window.hide();
		}
		else
		{
			showMainWindow(app);
		}
	}
}
