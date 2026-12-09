import {
  app,
  BrowserWindow,
  Menu,
  nativeImage,
  nativeTheme,
  shell,
  Tray,
  type MenuItemConstructorOptions,
} from "electron";
import { execFileSync, execSync } from "node:child_process";
import { join } from "node:path";
import { broadcast, registerIpc } from "./ipc.js";
import { isAuthSessionVerified, redactAuthSecrets } from "./libs/auth.js";
import { disconnect, initRuntime } from "./libs/runtime.js";
import { getAppearanceSettings, getGeneralSettings } from "./libs/settings.js";
import type { AppEvent, LoginItemStatus } from "./types.js";
import { DEV_URL, getIconPath, getPreloadPath, getUIPath, isAppUrl, isDev } from "./util.js";

const isMac = process.platform === "darwin";
const QUIT_TIMEOUT_MS = 3_000;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let forceQuit = false;
let quitting = false;

function isPortableBuild(): boolean {
  return Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE);
}

function getLoginItemStatus(): LoginItemStatus {
  if (isPortableBuild()) {
    return {
      openAtLogin: false,
      supported: false,
      reason: "Works in the installed app; unavailable in the portable build.",
    };
  }
  try {
    const current = app.getLoginItemSettings();
    return {
      openAtLogin: Boolean(current.openAtLogin),
      supported: true,
    };
  } catch {
    return {
      openAtLogin: false,
      supported: false,
      reason: "Start at login is not available on this system.",
    };
  }
}

function setLoginItemEnabled(enabled: boolean): LoginItemStatus {
  if (isPortableBuild()) {
    return {
      openAtLogin: false,
      supported: false,
      reason: "Works in the installed app; unavailable in the portable build.",
    };
  }
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
    const actual = Boolean(app.getLoginItemSettings().openAtLogin);
    if (actual !== enabled) {
      return {
        openAtLogin: actual,
        supported: false,
        reason: "Start at login is not supported in this build.",
      };
    }
    return { openAtLogin: actual, supported: true };
  } catch {
    return {
      openAtLogin: false,
      supported: false,
      reason: "Start at login is not available on this system.",
    };
  }
}

function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createTray(): void {
  try {
    const icon = nativeImage.createFromPath(getIconPath());
    if (icon.isEmpty()) {
      tray = null;
      return;
    }
    if (isMac) icon.setTemplateImage(true);
    const instance = new Tray(icon);
    instance.setToolTip("Alice Desktop");
    instance.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open Alice Desktop", click: () => showMainWindow() },
        { type: "separator" },
        {
          label: "Quit",
          click: () => {
            forceQuit = true;
            app.quit();
          },
        },
      ]),
    );
    instance.on("click", () => showMainWindow());
    instance.on("double-click", () => showMainWindow());
    tray = instance;
  } catch (error) {
    console.warn("[tray] failed to create tray icon; using normal close behavior:", error);
    tray = null;
  }
}

/** In development, a `.env` in the project root provides connection defaults. */
function loadDevEnv(): void {
  if (app.isPackaged) return;
  try {
    process.loadEnvFile(join(process.cwd(), ".env"));
  } catch {
    // No .env file - settings come from the Settings dialog.
  }
}

/**
 * Apps launched from Finder or a desktop launcher get a minimal PATH, so tools
 * the agent runs (git, node, package managers) would not be found. Take PATH
 * from the user's login shell instead.
 */
function inheritShellPath(): void {
  if (process.platform === "win32" || !app.isPackaged) return;
  try {
    const output = execFileSync(
      process.env.SHELL || "/bin/sh",
      ["-ilc", 'printf "__PATH__%s__PATH__" "$PATH"'],
      { encoding: "utf8", timeout: 5_000, stdio: ["ignore", "pipe", "ignore"] },
    );
    const path = output.match(/__PATH__(.+)__PATH__/s)?.[1];
    if (path) process.env.PATH = path;
  } catch {
    // Keep the inherited PATH.
  }
}

function sendMenuCommand(command: Extract<AppEvent, { type: "menu" }>["command"]): void {
  if (!isAuthSessionVerified()) return;
  if (!mainWindow) createWindow();
  mainWindow?.show();
  broadcast({ type: "menu", command });
}

function buildMenu(): Menu {
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              {
                label: "Settings...",
                accelerator: "CmdOrCtrl+,",
                click: () => sendMenuCommand("settings"),
              },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: "File",
      submenu: [
        { label: "New Chat", accelerator: "CmdOrCtrl+N", click: () => sendMenuCommand("new-chat") },
        ...(isMac
          ? []
          : ([
              {
                label: "Settings...",
                accelerator: "CmdOrCtrl+,",
                click: () => sendMenuCommand("settings"),
              },
            ] satisfies MenuItemConstructorOptions[])),
        { type: "separator" },
        isMac ? { role: "close" } : { role: "quit" },
      ],
    },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
  return Menu.buildFromTemplate(template);
}


/** Window title carries build identity: version + git SHA — a stale build
 *  ("v0.2.0" forever) is undetectable without it. */
function buildTitle(): string {
  try {
    const sha = execSync("git rev-parse --short HEAD", { cwd: app.getAppPath() })
      .toString()
      .trim();
    return `Alice Desktop v${app.getVersion()} (${sha})`;
  } catch {
    return `Alice Desktop v${app.getVersion()}`;
  }
}

function createWindow(): void {
  const appearanceTheme = getAppearanceSettings().theme;
  nativeTheme.themeSource = appearanceTheme;
  const isDarkWindow =
    appearanceTheme === "dark" || (appearanceTheme === "system" && nativeTheme.shouldUseDarkColors);

  mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 760,
    minHeight: 520,
    show: false,
    icon: getIconPath(),
    autoHideMenuBar: true,
    backgroundColor: isDarkWindow ? "#141414" : "#ffffff",
    ...(isMac
      ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 15, y: 18 } }
      : {}),
    webPreferences: { preload: getPreloadPath() },
  });

  mainWindow.once("ready-to-show", () => {
    const openedQuietly =
      (process.argv.includes("--hidden") || app.getLoginItemSettings().wasOpenedAtLogin) &&
      tray !== null &&
      !tray.isDestroyed() &&
      getGeneralSettings().keepRunningInTray;
    if (!openedQuietly) mainWindow?.show();
  });
  mainWindow.on("close", (event) => {
    if (forceQuit) return;
    if (tray && !tray.isDestroyed() && getGeneralSettings().keepRunningInTray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  // Links in agent output open in the browser, never inside the app window.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    if (/^https?:\/\//.test(url)) void shell.openExternal(url);
  });

  // Dev-only: surface renderer console + load failures in the main-process
  // log. Without this, renderer-side crashes (e.g. a CSP-blocked preamble)
  // are invisible from main and present as an unexplained blank window.
  if (isDev()) {
    mainWindow.webContents.on("console-message", (details) => {
      console.log(
        `[renderer:${details.level}] ${details.sourceId}:${details.lineNumber} ${redactAuthSecrets(details.message)}`,
      );
    });
    mainWindow.webContents.on("did-fail-load", (_event, code, desc, url) => {
      console.log(`[renderer:did-fail-load] ${code} ${redactAuthSecrets(desc)} ${url}`);
    });
  }

  mainWindow.setTitle(buildTitle());
  if (isDev()) void mainWindow.loadURL(DEV_URL);
  else void mainWindow.loadFile(getUIPath());
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  if (process.platform === "win32") app.setAppUserModelId("dev.argusai.alice");

  app.on("second-instance", () => {
    showMainWindow();
  });

  void app.whenReady().then(() => {
    loadDevEnv();
    inheritShellPath();
    Menu.setApplicationMenu(buildMenu());
    registerIpc({ loginItem: { getLoginItemStatus, setLoginItemEnabled } });
    initRuntime(broadcast);
    createTray();
    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else showMainWindow();
    });
  });

  app.on("will-quit", () => {
    // Adopted (external) registrations survive the app; owned ones die with it.
    void import("./libs/remote-env.js")
      .then((m) => m.shutdownAdoption())
      .catch(() => {
        // module not loaded — nothing to stop
      });
  });

app.on("window-all-closed", () => {
    if (!isMac) app.quit();
  });

  // Stop running turns and the Letta runtime, then exit. `app.exit` is used
  // for the second step because the quit sequence was already interrupted once.
  app.on("before-quit", (event) => {
    forceQuit = true;
    event.preventDefault();
    if (quitting) return;
    quitting = true;
    if (tray && !tray.isDestroyed()) {
      tray.destroy();
      tray = null;
    }
    const timeout = new Promise((resolve) => setTimeout(resolve, QUIT_TIMEOUT_MS));
    void Promise.race([disconnect(), timeout]).finally(() => {
      // app.exit() does NOT emit will-quit — stop the registration here or
      // the spawned letta server orphans and the machine stays routable
      // while the app is closed (Uncia finding 1).
      // app.exit() does not wait for dynamic imports — best-effort stop.
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports -- app.exit() below cannot await a dynamic import; require is the only synchronous path
        require("./libs/remote-env.js").shutdownAdoption();
      } catch {
        // module not loaded — nothing to stop
      }
      app.exit(0);
    });
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => app.quit());
  }
}
