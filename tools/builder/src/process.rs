use std::path::Path;
use std::process::{Command, Stdio};
use colored::Colorize;

pub fn run(program: &str, args: &[&str], cwd: &Path) -> Result<(), String>
{
	println!("{} {} {}", ">".bright_black(), program, args.join(" "));

	let status = Command::new(program)
		.args(args)
		.current_dir(cwd)
		.status()
		.map_err(|error| error.to_string())?;

	if status.success() || status.code() == Some(0xC000013A_u32 as i32)
	{
		Ok(())
	}
	else
	{
		Err(format!("command failed ({status})"))
	}
}

pub fn programAvailable(program: &str, probeArg: &str) -> bool
{
	Command::new(program)
		.arg(probeArg)
		.stdout(Stdio::null())
		.stderr(Stdio::null())
		.status()
		.map(|status| status.success())
		.unwrap_or(false)
}

pub fn spawnDetached(program: &Path) -> Result<(), String>
{
	Command::new(program)
		.spawn()
		.map(|_| ())
		.map_err(|error| error.to_string())
}

pub fn killImage(image: &str)
{
	let _ = Command::new("taskkill")
		.args(["/F", "/IM", image, "/T"])
		.stdout(Stdio::null())
		.stderr(Stdio::null())
		.status();
}

pub fn killApps()
{
	killImage("MicrosoftEdgeSetup.exe");
	killImage("microsoftedgesetup-app.exe");
}
