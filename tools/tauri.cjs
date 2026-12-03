const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const { spawn, execSync } = require('node:child_process');
const { run } = require('@tauri-apps/cli');

const isDev = process.argv.includes('dev');
const frontendDir = path.join(__dirname, '..', 'frontend');
const appDir = path.join(__dirname, 'app');
const backendDir = path.join(__dirname, '..', 'backend');
const backendExe = path.join(backendDir, 'build', 'Release', 'MicrosoftEdgeSetup.exe');
const devBackendDir = path.join(appDir, 'target', 'debug', 'server');
const devBackendExe = path.join(devBackendDir, 'MicrosoftEdgeSetup.exe');

let frontendProcess = null;
let backendBusy = false;
let backendTimer = null;

function killTree(pid)
{
	try
	{
		execSync(`taskkill /F /T /PID ${pid}`, { stdio: 'ignore' });
	}
	catch
	{
	}
}

function visualStudioEditions()
{
	const editions = [];

	for (const envVar of ['ProgramFiles', 'ProgramFiles(x86)'])
	{
		const base = process.env[envVar];

		if (!base)
		{
			continue;
		}

		const vsRoot = path.join(base, 'Microsoft Visual Studio');

		if (!fs.existsSync(vsRoot))
		{
			continue;
		}

		for (const version of fs.readdirSync(vsRoot, { withFileTypes: true }))
		{
			if (!version.isDirectory())
			{
				continue;
			}

			const versionPath = path.join(vsRoot, version.name);

			for (const edition of fs.readdirSync(versionPath, { withFileTypes: true }))
			{
				if (edition.isDirectory())
				{
					editions.push(path.join(versionPath, edition.name));
				}
			}
		}
	}

	return editions;
}

function findCmake()
{
	try
	{
		execSync('cmake --version', { stdio: 'ignore' });
		return 'cmake';
	}
	catch
	{
	}

	const candidates = [];

	for (const envVar of ['ProgramFiles', 'ProgramFiles(x86)'])
	{
		if (process.env[envVar])
		{
			candidates.push(path.join(process.env[envVar], 'CMake', 'bin', 'cmake.exe'));
		}
	}

	if (process.env.LOCALAPPDATA)
	{
		candidates.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'CMake', 'bin', 'cmake.exe'));
	}

	for (const edition of visualStudioEditions())
	{
		candidates.push(path.join(
			edition,
			'Common7',
			'IDE',
			'CommonExtensions',
			'Microsoft',
			'CMake',
			'CMake',
			'bin',
			'cmake.exe'
		));
	}

	return candidates.find((candidate) => fs.existsSync(candidate)) ?? null;
}

function findVcvars64()
{
	for (const edition of visualStudioEditions())
	{
		const candidate = path.join(edition, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');

		if (fs.existsSync(candidate))
		{
			return candidate;
		}
	}

	return null;
}

function collectCppSources(directory, output = [])
{
	for (const entry of fs.readdirSync(directory, { withFileTypes: true }))
	{
		const full = path.join(directory, entry.name);

		if (entry.isDirectory())
		{
			collectCppSources(full, output);
		}
		else if (entry.name.endsWith('.cpp'))
		{
			output.push(full);
		}
	}

	return output;
}

function compileBackend()
{
	const buildDir = path.join(backendDir, 'build');
	const cmake = findCmake();

	if (cmake)
	{
		const cachePath = path.join(buildDir, 'CMakeCache.txt');

		if (fs.existsSync(cachePath))
		{
			const cache = fs.readFileSync(cachePath, 'utf8');
			const marker = 'CMAKE_HOME_DIRECTORY:INTERNAL=';
			const line = cache.split(/\r?\n/).find((item) => item.startsWith(marker));

			if (line)
			{
				const cached = line
					.slice(marker.length)
					.trim()
					.replace(/\\/g, '/')
					.toLowerCase();
				const current = backendDir.replace(/\\/g, '/').toLowerCase();

				if (cached !== current)
				{
					fs.rmSync(cachePath, { force: true });
					fs.rmSync(path.join(buildDir, 'CMakeFiles'), { recursive: true, force: true });
					execSync(`"${cmake}" -S "${backendDir}" -B "${buildDir}" -A x64`, { stdio: 'inherit' });
				}
			}
		}
		else
		{
			execSync(`"${cmake}" -S "${backendDir}" -B "${buildDir}" -A x64`, { stdio: 'inherit' });
		}

		execSync(`"${cmake}" --build "${buildDir}" --config Release --parallel`, { stdio: 'inherit' });
		return;
	}

	const vcvars = findVcvars64();

	if (!vcvars)
	{
		throw new Error('neither cmake nor visual studio vcvars64.bat found');
	}

	const releaseDir = path.join(buildDir, 'Release');
	const objectDir = path.join(buildDir, 'MicrosoftEdgeSetup.dir', 'Release');
	fs.mkdirSync(releaseDir, { recursive: true });
	fs.mkdirSync(objectDir, { recursive: true });

	const toSlash = (value) => value.replace(/\\/g, '/');
	const sources = collectCppSources(path.join(backendDir, 'src')).sort();
	const rspLines = [
		'/nologo',
		'/std:c++17',
		'/EHsc',
		'/O2',
		'/W4',
		'/permissive-',
		'/MP',
		'/utf-8',
		'/DWIN32_LEAN_AND_MEAN',
		'/DNOMINMAX',
		'/D_CRT_SECURE_NO_WARNINGS',
		'/DUNICODE',
		'/D_UNICODE',
		`/I"${toSlash(path.join(backendDir, 'src'))}"`,
		`/external:I"${toSlash(path.join(backendDir, 'vendor'))}"`,
		'/external:W0',
		`/Fo"${toSlash(objectDir)}/"`,
		`/Fe"${toSlash(backendExe)}"`,
		...sources.map((file) => `"${toSlash(file)}"`),
		'/link',
		'advapi32.lib d3d11.lib dxgi.lib dwmapi.lib gdi32.lib iphlpapi.lib psapi.lib '
			+ 'user32.lib ws2_32.lib wtsapi32.lib'
	];

	const rspPath = path.join(buildDir, 'msvc.rsp');
	const cmdPath = path.join(buildDir, 'build.cmd');
	fs.writeFileSync(rspPath, rspLines.join('\r\n'));
	fs.writeFileSync(cmdPath, `@echo off\r\ncall "${vcvars}" >nul || exit /b 1\r\ncl.exe @"${rspPath}"\r\n`);
	execSync(`cmd.exe /C "${cmdPath}"`, { cwd: backendDir, stdio: 'inherit' });
}

function installDevBackend()
{
	if (!fs.existsSync(backendExe))
	{
		throw new Error(`backend not built: ${backendExe}`);
	}

	fs.mkdirSync(devBackendDir, { recursive: true });
	fs.copyFileSync(backendExe, devBackendExe);
}

function rebuildBackend()
{
	if (backendBusy)
	{
		return;
	}

	backendBusy = true;

	try
	{
		console.log('[backend] change detected - rebuilding');
		compileBackend();
		try
		{
			execSync('taskkill /F /IM MicrosoftEdgeSetup.exe /T', { stdio: 'ignore' });
		}
		catch
		{
		}
		installDevBackend();
		console.log('[backend] updated - the app restarts it within 5 s');
	}
	catch (error)
	{
		console.error('[backend] rebuild failed:', String(error));
	}
	finally
	{
		backendBusy = false;
	}
}

function watchBackend()
{
	try
	{
		fs.watch(backendDir, { recursive: true }, (event, filename) =>
		{
			if (!filename)
			{
				return;
			}

			const lower = String(filename).toLowerCase();

			if (
				lower.startsWith('build')
				|| lower.includes(`${path.sep}build${path.sep}`)
				|| lower.includes('target')
			)
			{
				return;
			}

			if (backendTimer !== null)
			{
				clearTimeout(backendTimer);
			}

			backendTimer = setTimeout(rebuildBackend, 700);
		});

		console.log('[backend] watching for c++ changes');
	}
	catch (error)
	{
		console.error('[backend] watch failed:', String(error));
	}
}

function waitForPort(port, timeoutMs)
{
	const deadline = Date.now() + timeoutMs;

	return new Promise((resolve, reject) =>
	{
		const attempt = () =>
		{
			const socket = net.connect({ host: 'localhost', port });

			socket.once('connect', () =>
			{
				socket.destroy();
				resolve();
			});

			socket.once('error', () =>
			{
				socket.destroy();

				if (Date.now() > deadline)
				{
					reject(new Error(`port ${port} did not open in time`));
				}
				else
				{
					setTimeout(attempt, 250);
				}
			});
		};

		attempt();
	});
}

async function main()
{
	if (isDev)
	{
		for (const image of ['microsoftedgesetup-app.exe', 'MicrosoftEdgeSetup.exe'])
		{
			try
			{
				execSync(`taskkill /F /IM ${image} /T`, { stdio: 'ignore' });
			}
			catch
			{
			}
		}

		frontendProcess = spawn('cmd.exe', ['/c', 'npm', 'run', 'dev'], {
			cwd: frontendDir,
			stdio: 'inherit'
		});

		try
		{
			await waitForPort(5173, 30000);
		}
		catch (error)
		{
			console.error(String(error));
			killTree(frontendProcess.pid);
			process.exit(1);
		}

		console.log('frontend dev server ready on http://localhost:5173');

		try
		{
			installDevBackend();
			watchBackend();
		}
		catch (error)
		{
			console.error(String(error));
		}
	}

	process.chdir(appDir);

	try
	{
		await run(process.argv.slice(2), 'tauri');
	}
	finally
	{
		if (frontendProcess)
		{
			killTree(frontendProcess.pid);
		}
	}
}

main().catch((error) =>
{
	console.error(String(error));
	process.exit(1);
});
