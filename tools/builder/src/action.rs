use std::fs;
use std::path::{Path, PathBuf};
use colored::Colorize;
use crate::constants;
use crate::process;

#[derive(Clone, Copy)]
pub enum Action
{
	Build,
	BuildAndRun,
	DevMode,
	Run,
	Clean,
	Exit
}

impl Action
{
	pub fn label(&self) -> &'static str
	{
		match self
		{
			Action::Build => "build",
			Action::BuildAndRun => "build and run",
			Action::DevMode => "run in dev mode",
			Action::Run => "run",
			Action::Clean => "clean",
			Action::Exit => "exit"
		}
	}

	pub fn run(&self) -> Result<(), String>
	{
		match self
		{
			Action::Build => build(),
			Action::BuildAndRun =>
			{
				build()?;
				launch()
			}
			Action::DevMode => devMode(),
			Action::Run => launch(),
			Action::Clean => clean(),
			Action::Exit => Ok(())
		}
	}
}

fn visualStudioRoots() -> Vec<PathBuf>
{
	let mut roots = Vec::new();

	for envVar in ["ProgramFiles", "ProgramFiles(x86)"]
	{
		if let Some(base) = std::env::var_os(envVar)
		{
			roots.push(PathBuf::from(base).join("Microsoft Visual Studio"));
		}
	}

	roots
}

fn visualStudioEditions() -> Vec<PathBuf>
{
	let mut editions = Vec::new();

	for root in visualStudioRoots()
	{
		let Ok(versions) = fs::read_dir(&root) else
		{
			continue;
		};

		for version in versions.flatten()
		{
			let Ok(children) = fs::read_dir(version.path()) else
			{
				continue;
			};

			for child in children.flatten()
			{
				if child.path().is_dir()
				{
					editions.push(child.path());
				}
			}
		}
	}

	editions
}

fn findCmake() -> Option<String>
{
	if process::programAvailable("cmake", "--version")
	{
		return Some("cmake".to_string());
	}

	let mut candidates = Vec::new();

	for envVar in ["ProgramFiles", "ProgramFiles(x86)"]
	{
		if let Some(base) = std::env::var_os(envVar)
		{
			candidates.push(PathBuf::from(base).join("CMake").join("bin").join("cmake.exe"));
		}
	}

	if let Some(local) = std::env::var_os("LOCALAPPDATA")
	{
		candidates.push(PathBuf::from(local).join("Programs").join("CMake").join("bin").join("cmake.exe"));
	}

	for edition in visualStudioEditions()
	{
		candidates.push(
			edition
				.join("Common7")
				.join("IDE")
				.join("CommonExtensions")
				.join("Microsoft")
				.join("CMake")
				.join("CMake")
				.join("bin")
				.join("cmake.exe")
		);
	}

	candidates
		.into_iter()
		.find(|candidate| candidate.is_file())
		.map(|candidate| candidate.to_string_lossy().to_string())
}

fn findVcvars64() -> Option<PathBuf>
{
	visualStudioEditions()
		.into_iter()
		.map(|edition| edition.join("VC").join("Auxiliary").join("Build").join("vcvars64.bat"))
		.find(|candidate| candidate.is_file())
}

fn normalizeCachePath(value: &str) -> String
{
	let trimmed = value.trim().trim_start_matches(r"\\?\");
	trimmed.replace('\\', "/").to_lowercase()
}

fn isStaleCmakeCache(buildDir: &Path, sourceDir: &Path) -> bool
{
	let cacheFile = buildDir.join("CMakeCache.txt");
	let Ok(contents) = fs::read_to_string(&cacheFile) else
	{
		return false;
	};

	let marker = "CMAKE_HOME_DIRECTORY:INTERNAL=";
	let Some(line) = contents.lines().find(|entry| entry.starts_with(marker)) else
	{
		return false;
	};

	let cached = normalizeCachePath(&line[marker.len()..]);
	let current = normalizeCachePath(&sourceDir.to_string_lossy());
	cached != current
}

fn collectCppSources(directory: &Path, sources: &mut Vec<PathBuf>) -> Result<(), String>
{
	let entries = fs::read_dir(directory).map_err(|error| error.to_string())?;

	for entry in entries.flatten()
	{
		let path = entry.path();

		if path.is_dir()
		{
			collectCppSources(&path, sources)?;
		}
		else if path.extension().and_then(|ext| ext.to_str()) == Some("cpp")
		{
			sources.push(path);
		}
	}

	Ok(())
}

fn buildBackendWithMsvc(vcvars: &Path) -> Result<(), String>
{
	let backend = constants::backendDir();
	let build = constants::backendBuildDir();
	let releaseDir = build.join("Release");
	let objectDir = build.join("MicrosoftEdgeSetup.dir").join("Release");

	fs::create_dir_all(&releaseDir).map_err(|error| error.to_string())?;
	fs::create_dir_all(&objectDir).map_err(|error| error.to_string())?;

	let mut sources = Vec::new();
	collectCppSources(&backend.join("src"), &mut sources)?;
	sources.sort();

	if sources.is_empty()
	{
		return Err("no backend c++ sources found".to_string());
	}

	let srcInclude = backend.join("src").to_string_lossy().replace('\\', "/");
	let vendorInclude = backend.join("vendor").to_string_lossy().replace('\\', "/");
	let objectPath = objectDir.to_string_lossy().replace('\\', "/");
	let outputExe = releaseDir.join(constants::backendExeName).to_string_lossy().replace('\\', "/");

	let mut rspLines = vec![
		"/nologo".to_string(),
		"/std:c++17".to_string(),
		"/EHsc".to_string(),
		"/O2".to_string(),
		"/W4".to_string(),
		"/permissive-".to_string(),
		"/MP".to_string(),
		"/utf-8".to_string(),
		"/DWIN32_LEAN_AND_MEAN".to_string(),
		"/DNOMINMAX".to_string(),
		"/D_CRT_SECURE_NO_WARNINGS".to_string(),
		"/DUNICODE".to_string(),
		"/D_UNICODE".to_string(),
		format!("/I\"{srcInclude}\""),
		format!("/external:I\"{vendorInclude}\""),
		"/external:W0".to_string(),
		format!("/Fo\"{objectPath}/\""),
		format!("/Fe\"{outputExe}\"")
	];

	for source in &sources
	{
		rspLines.push(format!("\"{}\"", source.to_string_lossy().replace('\\', "/")));
	}

	rspLines.push("/link".to_string());
	rspLines.push(
		"advapi32.lib d3d11.lib dxgi.lib dwmapi.lib gdi32.lib iphlpapi.lib psapi.lib user32.lib \
ws2_32.lib wtsapi32.lib"
			.to_string()
	);

	let rspPath = build.join("msvc.rsp");
	fs::write(&rspPath, rspLines.join("\r\n")).map_err(|error| error.to_string())?;

	let cmdPath = build.join("build.cmd");
	let cmdBody = format!(
		"@echo off\r\ncall \"{}\" >nul || exit /b 1\r\ncl.exe @\"{}\"\r\n",
		vcvars.display(),
		rspPath.display()
	);
	fs::write(&cmdPath, cmdBody).map_err(|error| error.to_string())?;

	let cmdArg = cmdPath.to_string_lossy().to_string();
	process::run("cmd.exe", &["/C", &cmdArg], &backend)
}

fn buildBackend() -> Result<(), String>
{
	process::killApps();
	std::thread::sleep(std::time::Duration::from_millis(400));

	let root = constants::kitRoot();
	let source = constants::backendDir();
	let build = constants::backendBuildDir();

	if let Some(cmake) = findCmake()
	{
		if isStaleCmakeCache(&build, &source)
		{
			let _ = fs::remove_file(build.join("CMakeCache.txt"));
			let _ = fs::remove_dir_all(build.join("CMakeFiles"));
		}

		let sourceArg = source.to_string_lossy().to_string();
		let buildArg = build.to_string_lossy().to_string();

		process::run(&cmake, &["-S", &sourceArg, "-B", &buildArg, "-A", "x64"], &root)?;
		return process::run(&cmake, &["--build", &buildArg, "--config", "Release", "--parallel"], &root);
	}

	if let Some(vcvars) = findVcvars64()
	{
		println!("  {} cmake not found - building backend via msvc", "note".yellow());
		return buildBackendWithMsvc(&vcvars);
	}

	if constants::backendExe().is_file()
	{
		println!("  {} cmake and msvc not found - using existing backend binary", "note".yellow());
		return Ok(());
	}

	Err("cmake or visual studio c++ build tools not found".to_string())
}

fn buildFrontend() -> Result<(), String>
{
	let frontend = constants::frontendDir();

	if !frontend.join("node_modules").exists()
	{
		process::run("npm.cmd", &["install", "--no-audit", "--no-fund"], &frontend)?;
	}

	process::run("npm.cmd", &["run", "build"], &frontend)
}

fn buildApp() -> Result<(), String>
{
	let manifest = constants::appDir().join("Cargo.toml").to_string_lossy().to_string();
	process::run("cargo", &["build", "--manifest-path", &manifest, "--release", "--features", "standalone"],
		&constants::kitRoot())
}

fn copyInto(from: &Path, to: &Path) -> Result<(), String>
{
	match fs::copy(from, to)
	{
		Ok(_) => Ok(()),
		Err(_) =>
		{
			println!("  {} output in use - closing the running app", "note".yellow());
			process::killApps();
			std::thread::sleep(std::time::Duration::from_millis(800));
			fs::copy(from, to).map(|_| ()).map_err(|error| error.to_string())
		}
	}
}

fn package() -> Result<(), String>
{
	let app = constants::appExe();

	if !app.exists()
	{
		return Err("app exe not found - run \"build\" first".to_string());
	}

	fs::create_dir_all(constants::binDir()).map_err(|error| error.to_string())?;
	copyInto(&app, &constants::binAppExe())?;
	println!("  {}", format!("standalone output: {}", constants::binDir().display()).bright_black());
	Ok(())
}

fn build() -> Result<(), String>
{
	buildBackend()?;
	buildFrontend()?;
	buildApp()?;
	package()?;
	println!("\n{} built - start it with \"run\"", "ok".green());
	Ok(())
}

fn launch() -> Result<(), String>
{
	package()?;
	process::spawnDetached(&constants::binAppExe())?;
	println!("{} app started idle - it hides to the tray, start the run inside the app", "ok".green());
	Ok(())
}

fn installDevLayout() -> Result<(), String>
{
	let directory = constants::appTargetDir().join("debug").join("server");
	fs::create_dir_all(&directory).map_err(|error| error.to_string())?;
	fs::copy(constants::backendExe(), directory.join(constants::backendExeName))
		.map(|_| ())
		.map_err(|error| error.to_string())
}

fn ensureToolsDependencies() -> Result<(), String>
{
	let tools = constants::toolsDir();

	if !tools.join("node_modules").exists()
	{
		process::run("npm.cmd", &["install", "--no-audit", "--no-fund"], &tools)?;
	}

	let frontend = constants::frontendDir();

	if !frontend.join("node_modules").exists()
	{
		process::run("npm.cmd", &["install", "--no-audit", "--no-fund"], &frontend)?;
	}

	Ok(())
}

fn devMode() -> Result<(), String>
{
	buildBackend()?;
	installDevLayout()?;
	ensureToolsDependencies()?;

	process::run("node", &["tauri.cjs", "dev"], &constants::toolsDir())
}

fn clean() -> Result<(), String>
{
	process::killApps();
	std::thread::sleep(std::time::Duration::from_millis(400));

	let mut failed = 0;

	let targets = [
		constants::backendBuildDir(),
		constants::frontendDist(),
		constants::appTargetDir(),
		constants::binDir()
	];

	for path in targets
	{
		if !path.exists()
		{
			continue;
		}

		match fs::remove_dir_all(&path)
		{
			Ok(_) => println!("  removed {}", path.display()),
			Err(_) =>
			{
				process::killApps();
				std::thread::sleep(std::time::Duration::from_millis(600));

				match fs::remove_dir_all(&path)
				{
					Ok(_) => println!("  removed {}", path.display()),
					Err(error) =>
					{
						failed += 1;
						println!("  {} could not remove {}: {error}", "note".yellow(), path.display());
					}
				}
			}
		}
	}

	if failed == 0
	{
		println!("{} clean done (source and node_modules untouched)", "ok".green());
	}
	else
	{
		println!("{} clean incomplete - close anything using the folders above and retry", "note".yellow());
	}

	Ok(())
}
