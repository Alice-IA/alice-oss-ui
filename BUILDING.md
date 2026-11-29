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
Windows icon from one source image:

```
node scripts/make-icon.mjs <source.png> build/icon.ico build/icon.png \
  --crop=<left>,<top>,<side>
```

It emits 16, 24, 32, 48, 64, 128 and 256 px entries as PNG-compressed ICO
payloads (Windows Vista and later) plus a 512x512 PNG. It uses `sharp`, which is
already a transitive dependency, so nothing new is installed. `npm run
dist:win` picks `build/icon.ico` up through `win.icon` in
`electron-builder.json`; `templateIcon.png` is the same 512px PNG and is what
the window itself uses.

The current artwork keeps its black background on purpose: the figure's face is
negative space, so keying the background out would erase the face. Two steps
make it read at small sizes:

1. **Crop to the subject.** The source has a wide black margin — roughly 240px
   on each side of a 1254px square — so a plain resize leaves the figure tiny at
   16px. Find the bounding box of non-black pixels first:

   ```js
   // non-black bbox, then square it with ~18% padding
   if (r > 24 || g > 24 || b > 24) { /* extend bbox */ }
   ```

   For the current source that gave `--crop=169,145,932`.

2. **Round the outer corners** at 22% radius. This is applied as a `dest-in`
   composite mask, so every black pixel inside the shape is untouched and only
   the corners become transparent.

To make a new icon, crop to the artwork, pass the numbers above, and check the
result at 16 and 32 px before shipping — that is where these decisions show up.
