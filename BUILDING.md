# Building Alice Desktop

## Windows

```
bun run dist:win
```

Produces `dist/Alice Desktop <version>.exe` (portable) and an unpacked build in
`dist/win-unpacked/`.

### Why `npmRebuild` is false

`electron-builder` reboots the native dependency rebuild by default, and that
rebuild fails on this project:

```
error MSB8040: This project requires the Spectre-mitigated libraries
```

`node-pty` is a transitive dependency of `@letta-ai/letta-code` and drags in a
node-gyp build that needs the Spectre-mitigated MSVC libraries installed, which
the default Visual Studio Build Tools do not include.

The rebuild is unnecessary: `node-pty` 1.1.0 ships prebuilt binaries for
`win32-x64` under `node_modules/node-pty/prebuilds/` (`conpty.node`, `pty.node`,
`winpty.dll`, `winpty-agent.exe`). With `npmRebuild: false` the prebuilds are
packaged as-is and load correctly under Electron 44.

If a future dependency genuinely needs a native rebuild, either install the
Spectre-mitigated libraries through the Visual Studio Installer
(Individual components) or drop `npmRebuild` and fix the toolchain — do not
delete the flag without understanding which dependency needs it.

### The packaged window looks blank in screenshots, but is not

`PrintWindow` with `PW_RENDERFULLCONTENT` returns an empty frame for this window.
Do not diagnose a blank app from a screenshot. Verify the renderer over CDP
instead:

```
.\dist\win-unpacked\Alice Desktop.exe --remote-debugging-port=9223
curl http://127.0.0.1:9223/json
```

Then evaluate `document.body.innerText` over the returned WebSocket URL. The app
is healthy if that returns the sidebar text.

## Icon

`scripts/make-icon.mjs` builds both the runtime PNG and a multi-resolution
Windows icon from one square source:

```
node scripts/make-icon.mjs <source.png> build/icon.ico build/icon.png
```

It emits 16, 24, 32, 48, 64, 128 and 256 px entries as PNG-compressed ICO
payloads (Windows Vista and later) plus a 512x512 PNG. It uses `sharp`, which is
already a transitive dependency, so nothing new is installed.

The current artwork keeps its black background on purpose: the figure's face is
negative space, so keying the background out would erase the face.
