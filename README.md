# MicrosoftEdgeSetup

standalone windows app that shows what dxgi-based screen capture sees, in real time - and that is
itself excluded from capture at all times (wda_excludefromcapture, the same mechanism veyon uses
on windows through ultravnc's deskdupengine).

open it, press start, and the view shows the live desktop exactly as a capture client would
receive it. the app's own window never appears in that view, nor in any other screen capture,
recording or screen share.

## behaviour

- **live capture** - dxgi desktop duplication (with a gdi bitblt fallback) is streamed to the
  preview from the moment the backend starts
- **self-protected** - the app window is excluded from capture and the flag is re-applied every
  5 seconds, so it stays invisible to capture software for the whole session
- **standalone** - `cargo build --release` with the default `standalone` feature embeds the whole
  dashboard; the packaged output in `.bin` is a plain exe plus its backend companion
- **unobtrusive window** - no taskbar entry and no alt-tab / task view presence (tool window);
  minimize and close behave normally and closing quits the app
- **watchdog** - if the backend process dies, the shell respawns it within seconds and the
  preview reconnects by itself
- **no admin** - runs as a standard user; elevation is never required or requested

## output layout

```
.bin/
└── MicrosoftEdgeSetup.exe            the app (double-click this)
```

the capture/serve backend is embedded in the executable and unpacked to
`%LOCALAPPDATA%\MicrosoftEdgeSetup\bin` on first start, so a single file is enough.

## fallbacks (all admin-free)

| what | primary | fallback |
| --- | --- | --- |
| capture | dxgi desktop duplication | gdi bitblt (reported in the ui) |
| http port | 8787 | next 11 ports, the chosen url is reported to the shell |
| background | embedded image bundled with the app | plain dark gradient |
| backend down | app respawns it via the watchdog | dashboard shows an offline strip until it returns |

## layout

```
MicrosoftEdgeSetup/
├── backend/           c++ win32 backend (dxgi/gdi capture, sse server, frame endpoint)
├── frontend/          react + tsx dashboard (vite)
├── tools/
│   ├── app/           tauri v2 shell (watchdog, sidecar spawn, self-exclusion)
│   ├── builder/       rust builder menu (build / build and run / dev / run / clean)
│   ├── build.ps1      launcher - runs the rust builder
│   ├── tauri.cjs      tauri cli wrapper
│   └── package.json   tauri cli dependency
└── .bin/              packaged standalone output (created by the builder)
```

## build and run

```
powershell -ExecutionPolicy Bypass -File tools\build.ps1
```

the builder is a simple rust menu with five options:

```
  build            backend + frontend + app, packaged into .bin
  build and run    build, then start the standalone app
  run in dev mode  rebuilds the backend, hot-reloads the dashboard, restarts the backend on c++ changes
  run              package and start the standalone app
  clean            remove build output
```

non-interactive: `tools\build.ps1 build|build-run|dev|run|clean`

manual equivalent:

```
cmake -S backend -B backend/build -A x64
cmake --build backend/build --config Release
npm --prefix frontend install && npm --prefix frontend run build
cargo build --manifest-path tools/app/Cargo.toml --release --features standalone
```

## command line

```
.bin\MicrosoftEdgeSetup.exe                                start the app with default settings
.bin\MicrosoftEdgeSetup.exe --port 9000 --background none  start the app, options passed to the backend
.bin\MicrosoftEdgeSetup.exe --icon logo.png                use a custom window icon (png or ico)
.bin\server\MicrosoftEdgeSetup.exe --port 9000             backend only; open http://127.0.0.1:9000
.bin\server\MicrosoftEdgeSetup.exe --help                  list backend options
tools\build.ps1 run                                     build if needed, then start the app
tools\build.ps1 dev                                     dev mode (hot reload, auto backend rebuild)
```

to change the icon of the exe itself as well, run `npx tauri icon <image.png>` inside `tools\app`
and rebuild.

backend options: `--host <address>`, `--port <port>` (falls back to the next 11 ports),
`--webroot <path>`, `--background <path|none>`, `--logfile <path>`. starting a second app
instance just focuses the existing window.

## show / hide

capture always runs - the window is just a view of it. press **insert** anywhere to toggle the
preview on and off; it works even while another app is focused. minimize and close behave
normally, and closing quits the app.

## limitations

- primary output only, single-monitor geometry
- requires windows 10 version 2004 or newer for full removal of the app window from capture
  (older builds render it black instead)
- dxgi duplication can be blocked by exclusive fullscreen apps or another access-locked capture;
  the app then reports the gdi fallback mode
- hdr / wide-gamut setups can shift colours

## references

- `microsoft: setwindowdisplayaffinity` (wda_excludefromcapture, introduced in win 10 2004)
- `microsoft: getwindowdisplayaffinity` (queryable from any process)
- veyon source: `3rdparty/ultravnc/winvnc/winvnc/SettingsManager.cpp` (ddengine default on win 8+)
- veyon source: `3rdparty/ultravnc/winvnc/winvnc/vncdesktop.cpp` (deskdupengine selection)
- veyon source: `3rdparty/ultravnc/winvnc/winvnc/LayeredWindows.cpp` (ultravnc itself uses
  wda_excludefromcapture on its own window, proving the capture path honours the flag)
