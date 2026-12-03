#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![allow(non_snake_case, non_upper_case_globals)]

mod backend;
mod constants;
mod notes;
mod shell;
mod users;
mod util;

use tauri::{Manager, RunEvent};
use crate::backend::BackendState;

fn main()
{
	crate::util::log("app starting");

	let mut iconPath: Option<std::path::PathBuf> = None;
	let mut arguments = std::env::args().skip(1);

	while let Some(argument) = arguments.next()
	{
		if argument == "--icon"
		{
			iconPath = arguments.next().map(std::path::PathBuf::from);
		}
	}

	tauri::Builder::default()
		.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd|
		{
			shell::showMainWindow(app);
		}))
		.plugin(tauri_plugin_global_shortcut::Builder::new()
			.with_handler(|app, _shortcut, event|
			{
				if event.state() == tauri_plugin_global_shortcut::ShortcutState::Pressed
				{
					shell::toggleMainWindow(app);
				}
			})
			.build())
		.plugin(tauri_plugin_store::Builder::new().build())
		.plugin(tauri_plugin_window_state::Builder::default()
			.with_state_flags(tauri_plugin_window_state::StateFlags::POSITION | tauri_plugin_window_state::StateFlags::SIZE)
			.build())
		.manage(BackendState::default())
		.invoke_handler(tauri::generate_handler![
			backend::backend_url,
			backend::ensure_backend,
			notes::notes_load,
			notes::notes_save,
			notes::notes_write_file,
			notes::notes_read_file,
			notes::notes_delete_file,
			notes::notes_resources,
			notes::notes_read_resource,
			shell::toggle_shortcut,
			shell::set_toggle_shortcut,
			users::detected_hosts
		])
		.setup(move |app|
		{
			crate::util::log("setup starting");
			let probe = backend::probeBackend();
			crate::util::log(&format!("probe -> {probe:?}"));

			let resolved = match probe
			{
				Some(url) => Some(url),
				None =>
				{
					let found = backend::findBackend();
					crate::util::log(&format!("backend exe -> {found:?}"));

					found.and_then(|path| backend::spawnBackend(&path)).map(|(child, url)|
					{
						app.state::<BackendState>().storeChild(child);
						url
					})
				}
			};
			crate::util::log(&format!("resolved url -> {resolved:?}"));

			match resolved
			{
				Some(url) => app.state::<BackendState>().setUrl(url),
				None => app.state::<BackendState>().setUrl(constants::defaultBackendUrl.to_string())
			}

			if let Some(window) = app.get_webview_window("main")
			{
				crate::util::log(&format!("window url -> {:?}", window.url()));
				shell::excludeFromCapture(&window);
				shell::disableTransitions(&window);
			}

			let handle = app.handle().clone();
			std::thread::spawn(move ||
			{
				loop
				{
					std::thread::sleep(std::time::Duration::from_secs(5));

					let Some(window) = handle.get_webview_window("main") else
					{
						break;
					};

					shell::excludeFromCapture(&window);
				}
			});

			shell::restoreToggleShortcut(app.handle());

			if let Some(path) = &iconPath
			{
				shell::applyIcon(app.handle(), path);
			}

			shell::showMainWindow(app.handle());
			crate::util::log("setup complete");
			Ok(())
		})
		.build(tauri::generate_context!())
		.expect("failed to build MicrosoftEdgeSetup shell")
		.run(|app, event|
		{
			match event
			{
				RunEvent::ExitRequested { .. } => backend::killBackend(app),
				RunEvent::Exit => backend::killBackend(app),
				_ => {}
			}
		});
}
