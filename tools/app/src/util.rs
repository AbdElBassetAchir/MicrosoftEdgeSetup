use std::fs::OpenOptions;
use std::io::Write;

pub fn log(message: &str)
{
	if !crate::constants::enableAppLog
	{
		return;
	}

	let base = std::env::var("LOCALAPPDATA").unwrap_or_else(|_| std::env::temp_dir().to_string_lossy().to_string());
	let dir = std::path::Path::new(&base).join("MicrosoftEdgeSetup");
	let _ = std::fs::create_dir_all(&dir);

	if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(dir.join("app.log"))
	{
		let _ = writeln!(file, "{message}");
	}
}

pub fn extractMarkerValue(line: &str, marker: &str) -> Option<String>
{
	line.find(marker).map(|index| line[index + marker.len()..].trim().to_string())
}
