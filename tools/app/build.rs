#![allow(non_snake_case)]

use std::fs;
use std::path::{Path, PathBuf};

fn collectFiles(root: &Path, directory: &Path, entries: &mut Vec<(String, PathBuf)>)
{
	let Ok(readDir) = fs::read_dir(directory) else
	{
		return;
	};

	for item in readDir.flatten()
	{
		let path = item.path();

		if path.is_dir()
		{
			collectFiles(root, &path, entries);
		}
		else if path.is_file()
		{
			if let Ok(relative) = path.strip_prefix(root)
			{
				let normalized = relative.to_string_lossy().replace('\\', "/");
				entries.push((normalized, path));
			}
		}
	}
}

fn writeEmbeddedResources()
{
	let manifestDir = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
	let resourcesDir = manifestDir.join("..").join("..").join("resources");
	let outDir = PathBuf::from(std::env::var("OUT_DIR").unwrap_or_default());
	let targetFile = outDir.join("embeddedResources.rs");

	println!("cargo:rerun-if-changed={}", resourcesDir.display());

	let mut entries = Vec::new();

	if resourcesDir.is_dir()
	{
		collectFiles(&resourcesDir, &resourcesDir, &mut entries);
	}

	entries.sort_by(|left, right| left.0.cmp(&right.0));

	let mut generated = String::from("pub static embeddedResources: &[(&str, &[u8])] = &[\n");

	for (name, path) in entries
	{
		println!("cargo:rerun-if-changed={}", path.display());
		let absolute = fs::canonicalize(&path).unwrap_or(path);
		let escapedName = name.escape_default().to_string();
		let escapedPath = absolute.to_string_lossy().escape_default().to_string();
		generated.push_str(&format!("\t(\"{escapedName}\", include_bytes!(\"{escapedPath}\")),\n"));
	}

	generated.push_str("];\n");
	let _ = fs::write(targetFile, generated);
}

fn main()
{
	writeEmbeddedResources();
	tauri_build::build();
}
