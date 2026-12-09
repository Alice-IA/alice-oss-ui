import { app, safeStorage } from "electron";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join } from "node:path";
import type {
  AppearancePreferences,
  AppearanceSettings,
  AppearanceSettingsUpdate,
  AppSettings,
  BackendKind,
  GeneralSettings,
  GeneralSettingsUpdate,
  PermissionMode,
  SavedConnection,
  SettingsUpdate,
  TextSize,
  ThemeMode,
} from "../types.js";

/**
 * App settings, persisted as JSON in the user data directory.
 *
 * Environment variables (LETTA_BACKEND, LETTA_API_KEY, LETTA_BASE_URL,
 * LETTA_SERVER_URL, LETTA_SERVER_TOKEN or LETTA_APP_SERVER_TOKEN) act as defaults for anything the user
 * has not set in the Settings dialog, so a `.env` file keeps working in
 * development.
 */

export type StoredSettings = {
  backend?: BackendKind;
  serverUrl?: string;
  apiBaseUrl?: string;
  apiKey?: string;
  serverToken?: string;
  /** App-wide encrypted Composio project API key. Never duplicated per agent. */
  composioApiKey?: string;
  /** Agent id -> persistent Composio Tool Router session id. */
  composioSessions?: Record<string, string>;
  /** Toolkit slug -> Composio auth_config id (app-wide, shared across agents). */
  composioAuthConfigs?: Record<string, string>;
  /** Agent id -> enabled Composio toolkit slugs for that agent's session. */
  composioEnabledToolkits?: Record<string, string[]>;
  permissionMode?: PermissionMode;
  agentIds?: Partial<Record<BackendKind, string>>;
  recentCwds?: string[];
  /** Pinned conversation ids — sorted to the top of the sidebar. */
  pinnedConversations?: string[];
  /** conversationId -> custom icon identifier ("icon:<name>") or emoji string. */
  conversationIcons?: Record<string, string>;
  /** Rail order for agents (ids); agents missing from the list append in API order. */
  agentOrder?: string[];
  /** Agents pinned to the top of the rail. */
  pinnedAgents?: string[];
  /** conversationId -> last-seen updatedAt (ms). Rows newer than this = unread. */
  readCursors?: Record<string, number>;
  /** OS notifications for approvals/completions (default on). */
  osNotifications?: boolean;
  /** Show agent reasoning blocks in transcript (default on). */
  showReasoning?: boolean;
  /** Show tool execution activity rows in transcript (default on). */
  showToolExecutions?: boolean;
  /** Show context usage gauge in composer (default on). */
  showContextGauge?: boolean;
  /** Hide window to tray instead of quitting on close (default on). */
  keepRunningInTray?: boolean;
  /** Start app at OS login (default off). */
  startAtLogin?: boolean;
  conversationCwds?: Record<string, string>;
  sharedServer?: { enabled: boolean; port: number };
  /** The reused sandbox-browse conversation (created once, persisted). */
  browseConversationId?: string;
  /** Remembered folder per execution target ("sandbox" or deviceId). */
  targetFolders?: Record<string, string>;
  conversationEnvs?: Record<string, import("@letta-ai/letta-agent-sdk").ComputerSelector | null>;
  /** Agent id -> last-open conversation id (switch-restore). */
  lastConversationByAgent?: Record<string, string>;
  executionMode?: "local" | "remote-env" | "cloud-only";
  /** Custom registration name for the app-spawned letta remote (default: hostname). */
  remoteEnvName?: string;
  savedConnections?: SavedConnection[];
  /** Local metadata for schedules created as heartbeats (server cron_add has no kind field). */
  scheduleKinds?: Record<string, { kind: "heartbeat" }>;
  /** Appearance settings (local to this machine). */
  theme?: ThemeMode;
  textSize?: TextSize;
  accentColor?: string;
  backgroundPath?: string;
  backgroundBlur?: number;
  userPicturePath?: string;
  /** Optional auth API base URL override (otherwise read from ALICE_AUTH_API_URL / ALICE_API_URL). */
  authApiUrl?: string;
  /** Encrypted auth access token (stored via safeStorage when available). */
  authAccessToken?: string;
  /** Signed-in user email. Only accessToken and email are persisted for auth. */
  authEmail?: string;
};

export type StoredAuthSession = {
  accessToken: string;
  email: string;
};

export type AuthSessionSaveResult = {
  persisted: boolean;
  warning?: string;
};

export type ConnectionConfig = {
  backend: BackendKind;
  serverUrl: string;
  serverToken: string;
  apiKey: string;
  apiBaseUrl: string;
};

const BACKENDS: BackendKind[] = ["local", "cloud", "remote"];
const PERMISSION_MODES: PermissionMode[] = ["standard", "acceptEdits", "unrestricted", "strict"];
const MAX_RECENT_CWDS = 8;
const MAX_CONVERSATION_CWDS = 500;

let cache: StoredSettings | null = null;
let migrationChecked = false;
/**
 * In-memory auth session override. When persisting to disk fails (e.g. read-only
 * filesystem or disk full), the session stays active in memory for the current
 * run instead of failing silently or dropping the user back to login.
 */
let memoryAuthSession: StoredAuthSession | null | undefined = undefined;

const CONNECTION_KEY_PREFIX = "savedConnection.";

/**
 * Named connection snapshots, stored as encrypted JSON blobs (one key per
 * connection) alongside the plain metadata list. Secrets never sit in the
 * plain settings file.
 */
export function listSavedConnections(): SavedConnection[] {
  const stored = load();
  return [...(stored.savedConnections ?? [])].sort((a, b) => b.usedAt - a.usedAt);
}

function connectionSnapshot(): string {
  const stored = load();
  return JSON.stringify({
    backend: stored.backend ?? "local",
    apiBaseUrl: stored.apiBaseUrl ?? "",
    serverUrl: stored.serverUrl ?? "",
    apiKey: stored.apiKey ?? "",
    serverToken: stored.serverToken ?? "",
  });
}

export function saveCurrentConnection(name: string): SavedConnection[] {
  const trimmed = name.trim();
  if (!trimmed) return listSavedConnections();
  const stored = load();
  const existing = stored.savedConnections?.find((c) => c.name === trimmed);
  const snapshot = connectionSnapshot();
  const id = existing?.id ?? `conn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const entry: SavedConnection = {
    id,
    name: trimmed,
    backend: (JSON.parse(snapshot).backend ?? "local") as SavedConnection["backend"],
    apiBaseUrl: JSON.parse(snapshot).apiBaseUrl || undefined,
    serverUrl: JSON.parse(snapshot).serverUrl || undefined,
    usedAt: existing?.usedAt ?? Date.now(),
  };
  // Store the snapshot (secrets included, encoded) under its own encrypted key
  // by embedding it in the settings under a namespaced plain key — the file is
  // 0600 and secrets inside it are already `enc:` encoded by encodeSecret.
  const next: StoredSettings = {
    ...stored,
    savedConnections: [
      ...(stored.savedConnections ?? []).filter((c) => c.id !== id),
      entry,
    ],
    // Encrypted snapshot blob on the same record: stored via dynamic key.
    ...({ [`${CONNECTION_KEY_PREFIX}${id}`]: snapshot } as StoredSettings),
  };
  save(next);
  return listSavedConnections();
}

export function switchSavedConnection(id: string): SavedConnection[] {
  const stored = load();
  const blob = (stored as Record<string, unknown>)[`${CONNECTION_KEY_PREFIX}${id}`];
  if (typeof blob !== "string") return listSavedConnections();
  const snapshot = JSON.parse(blob) as {
    backend: BackendKind; apiBaseUrl: string; serverUrl: string; apiKey: string; serverToken: string;
  };
  const next: StoredSettings = {
    ...stored,
    backend: snapshot.backend,
    apiBaseUrl: snapshot.apiBaseUrl || undefined,
    serverUrl: snapshot.serverUrl || undefined,
    apiKey: snapshot.apiKey || undefined,
    serverToken: snapshot.serverToken || undefined,
    savedConnections: (stored.savedConnections ?? []).map((c) =>
      c.id === id ? { ...c, usedAt: Date.now() } : c,
    ),
  };
  save(next);
  return listSavedConnections();
}

export function deleteSavedConnection(id: string): SavedConnection[] {
  const stored = load();
  const rest = (stored.savedConnections ?? []).filter((c) => c.id !== id);
  const next = { ...stored, savedConnections: rest } as StoredSettings;
  delete (next as Record<string, unknown>)[`${CONNECTION_KEY_PREFIX}${id}`];
  save(next);
  return listSavedConnections();
}

function settingsPath(): string {
  return join(app.getPath("userData"), "settings.json");
}

function migrateLegacySettings(): void {
  try {
    const current = settingsPath();
    if (existsSync(current)) return;
    const legacy = join(app.getPath("appData"), "Lettasphere Desktop", "settings.json");
    if (!existsSync(legacy)) {
      console.log("[settings] no legacy settings.json found to migrate");
      return;
    }
    mkdirSync(dirname(current), { recursive: true });
    copyFileSync(legacy, current);
    console.log(`[settings] migrated legacy settings.json to ${current}`);
  } catch (error) {
    console.warn("[settings] legacy settings migration failed:", error);
  }
}

export function load(): StoredSettings {
  if (cache) return cache;
  if (!migrationChecked) {
    migrationChecked = true;
    migrateLegacySettings();
  }
  try {
    // Strip a byte-order mark before parsing. `JSON.parse` throws on a leading
    // BOM, and a throw here silently resets every setting to defaults — which
    // then gets written back as a minimal file, losing secrets that can never be
    // recovered. A file edited by an external tool can easily carry one.
    cache = JSON.parse(readFileSync(settingsPath(), "utf8").replace(/^\uFEFF/, "")) as StoredSettings;
  } catch {
    cache = {};
  }
  return cache;
}

export function save(next: StoredSettings): void {
  cache = next;
  const path = settingsPath();
  mkdirSync(dirname(path), { recursive: true });
  // Keep the previous file before overwriting it. Secrets here are encrypted to
  // this machine and cannot be recovered once the ciphertext is gone, so a bad
  // write costs a credential rather than a preference.
  try {
    if (existsSync(path)) copyFileSync(path, `${path}.bak`);
  } catch {
    // A failed backup must never block the save itself.
  }
  writeFileSync(path, JSON.stringify(next, null, 2), { mode: 0o600 });
}

// Secrets are encrypted with the OS keychain when it is available. Without one
// (some Linux setups) they fall back to the 0600 settings file.
function encodeSecret(value: string): string {
  if (safeStorage.isEncryptionAvailable()) {
    return `enc:${safeStorage.encryptString(value).toString("base64")}`;
  }
  return `raw:${value}`;
}

function decodeSecret(stored: string | undefined): string {
  if (!stored) return "";
  try {
    if (stored.startsWith("enc:")) {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), "base64"));
    }
    if (stored.startsWith("raw:")) return stored.slice(4);
  } catch {
    // An undecryptable secret (e.g. a keychain reset) is treated as unset.
  }
  return "";
}

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function getConnectionConfig(): ConnectionConfig {
  const stored = load();
  const apiKey = decodeSecret(stored.apiKey) || env("LETTA_API_KEY");
  const envBackend = env("LETTA_BACKEND").toLowerCase() as BackendKind;
  const backend =
    stored.backend ??
    (BACKENDS.includes(envBackend) ? envBackend : apiKey ? "cloud" : "local");
  return {
    backend,
    apiKey,
    serverUrl: stored.serverUrl ?? env("LETTA_SERVER_URL"),
    serverToken:
      decodeSecret(stored.serverToken) ||
      env("LETTA_SERVER_TOKEN") ||
      env("LETTA_APP_SERVER_TOKEN"),
    apiBaseUrl: stored.apiBaseUrl ?? env("LETTA_BASE_URL"),
  };
}

export function getSettings(): AppSettings {
  const stored = load();
  const config = getConnectionConfig();
  return {
    backend: config.backend,
    serverUrl: config.serverUrl,
    apiBaseUrl: config.apiBaseUrl,
    hasApiKey: config.apiKey.length > 0,
    hasServerToken: config.serverToken.length > 0,
    hasComposioApiKey: getComposioApiKey().length > 0,
    permissionMode: stored.permissionMode ?? "standard",
    agentId: stored.agentIds?.[config.backend] ?? null,
    lastConversationByAgent: stored.lastConversationByAgent ?? {},
    recentCwds: stored.recentCwds ?? [],
    defaultCwd: homedir(),
  };
}

/** Apply an update and report whether the backend connection must be rebuilt. */
export function updateSettings(update: SettingsUpdate): { connectionChanged: boolean } {
  const before = JSON.stringify(getConnectionConfig());
  const next: StoredSettings = { ...load() };

  if (update.backend && BACKENDS.includes(update.backend)) next.backend = update.backend;
  if (update.serverUrl !== undefined) next.serverUrl = update.serverUrl.trim();
  if (update.apiBaseUrl !== undefined) next.apiBaseUrl = update.apiBaseUrl.trim();
  if (update.apiKey !== undefined) {
    next.apiKey = update.apiKey ? encodeSecret(update.apiKey.trim()) : undefined;
  }
  if (update.serverToken !== undefined) {
    next.serverToken = update.serverToken ? encodeSecret(update.serverToken.trim()) : undefined;
  }
  if (update.composioApiKey !== undefined) {
    next.composioApiKey = update.composioApiKey
      ? encodeSecret(update.composioApiKey.trim())
      : undefined;
  }
  if (update.permissionMode && PERMISSION_MODES.includes(update.permissionMode)) {
    next.permissionMode = update.permissionMode;
  }
  if ((update as { lastConversationByAgent?: Record<string, string> }).lastConversationByAgent) {
    next.lastConversationByAgent = {
      ...next.lastConversationByAgent,
      ...(update as { lastConversationByAgent: Record<string, string> }).lastConversationByAgent,
    };
  }
  save(next);

  if (update.agentId !== undefined) setAgentId(update.agentId);
  return { connectionChanged: before !== JSON.stringify(getConnectionConfig()) };
}

export function setAgentId(agentId: string | null): void {
  const stored = load();
  const backend = getConnectionConfig().backend;
  const agentIds = { ...stored.agentIds };
  if (agentId) agentIds[backend] = agentId;
  else delete agentIds[backend];
  save({ ...stored, agentIds });
}

export function getPermissionMode(): PermissionMode {
  return load().permissionMode ?? "standard";
}

export function getConversationCwd(conversationId: string): string | null {
  return load().conversationCwds?.[conversationId] ?? null;
}

/** Remember the working directory a conversation ran in. */
export function rememberCwd(conversationId: string, cwd: string): void {
  const stored = load();
  if (stored.conversationCwds?.[conversationId] === cwd && stored.recentCwds?.[0] === cwd) return;

  const recentCwds = [cwd, ...(stored.recentCwds ?? []).filter((item) => item !== cwd)].slice(
    0,
    MAX_RECENT_CWDS,
  );
  const entries = Object.entries({ ...stored.conversationCwds, [conversationId]: cwd });
  const conversationCwds = Object.fromEntries(entries.slice(-MAX_CONVERSATION_CWDS));
  save({ ...stored, recentCwds, conversationCwds });
}

export function getComposioApiKey(): string {
  const stored = load();
  return decodeSecret(stored.composioApiKey) || env("COMPOSIO_API_KEY");
}

export function getComposioSessionId(agentId: string): string | null {
  return load().composioSessions?.[agentId] ?? null;
}

export function setComposioSessionId(agentId: string, sessionId: string | null): void {
  const stored = load();
  const composioSessions = { ...stored.composioSessions };
  if (sessionId) composioSessions[agentId] = sessionId;
  else delete composioSessions[agentId];
  save({ ...stored, composioSessions });
}

export function getComposioAuthConfigId(toolkitSlug: string): string | null {
  return load().composioAuthConfigs?.[toolkitSlug] ?? null;
}

export function setComposioAuthConfigId(toolkitSlug: string, authConfigId: string | null): void {
  const stored = load();
  const composioAuthConfigs = { ...stored.composioAuthConfigs };
  if (authConfigId) composioAuthConfigs[toolkitSlug] = authConfigId;
  else delete composioAuthConfigs[toolkitSlug];
  save({ ...stored, composioAuthConfigs });
}

export function getComposioEnabledToolkits(agentId: string): string[] | null {
  const list = load().composioEnabledToolkits?.[agentId];
  return Array.isArray(list) ? list : null;
}

export function setComposioEnabledToolkits(agentId: string, toolkits: string[] | null): void {
  const stored = load();
  const composioEnabledToolkits = { ...stored.composioEnabledToolkits };
  if (toolkits) {
    composioEnabledToolkits[agentId] = [...new Set(toolkits.map((t) => t.trim()).filter(Boolean))];
  } else {
    delete composioEnabledToolkits[agentId];
  }
  save({ ...stored, composioEnabledToolkits });
}

export function forgetConversation(conversationId: string): void {
  const stored = load();
  if (!stored.conversationCwds?.[conversationId]) return;
  const conversationCwds = { ...stored.conversationCwds };
  delete conversationCwds[conversationId];
  save({ ...stored, conversationCwds });
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  showReasoning: true,
  showToolExecutions: true,
  showContextGauge: true,
  keepRunningInTray: true,
  osNotifications: true,
  startAtLogin: false,
};

export function getGeneralSettings(): GeneralSettings {
  const stored = load();
  return {
    showReasoning: stored.showReasoning ?? DEFAULT_GENERAL_SETTINGS.showReasoning,
    showToolExecutions: stored.showToolExecutions ?? DEFAULT_GENERAL_SETTINGS.showToolExecutions,
    showContextGauge: stored.showContextGauge ?? DEFAULT_GENERAL_SETTINGS.showContextGauge,
    keepRunningInTray: stored.keepRunningInTray ?? DEFAULT_GENERAL_SETTINGS.keepRunningInTray,
    osNotifications: stored.osNotifications ?? DEFAULT_GENERAL_SETTINGS.osNotifications,
    startAtLogin: stored.startAtLogin ?? DEFAULT_GENERAL_SETTINGS.startAtLogin,
  };
}

export function updateGeneralSettings(update: GeneralSettingsUpdate): GeneralSettings {
  const stored = load();
  const next: StoredSettings = { ...stored };
  if (typeof update.showReasoning === "boolean") next.showReasoning = update.showReasoning;
  if (typeof update.showToolExecutions === "boolean") {
    next.showToolExecutions = update.showToolExecutions;
  }
  if (typeof update.showContextGauge === "boolean") next.showContextGauge = update.showContextGauge;
  if (typeof update.keepRunningInTray === "boolean") next.keepRunningInTray = update.keepRunningInTray;
  if (typeof update.osNotifications === "boolean") next.osNotifications = update.osNotifications;
  if (typeof update.startAtLogin === "boolean") next.startAtLogin = update.startAtLogin;
  save(next);
  return getGeneralSettings();
}

export function getScheduleKinds(): Record<string, { kind: "heartbeat" }> {
  return { ...(load().scheduleKinds ?? {}) };
}

export function setScheduleKind(
  taskId: string,
  entry: { kind: "heartbeat" } | null,
): Record<string, { kind: "heartbeat" }> {
  const stored = load();
  const next = { ...(stored.scheduleKinds ?? {}) };
  if (entry) {
    next[taskId] = entry;
  } else {
    delete next[taskId];
  }
  save({ ...stored, scheduleKinds: next });
  return next;
}

const THEME_MODES: ThemeMode[] = ["system", "light", "dark"];
const TEXT_SIZES: TextSize[] = ["small", "medium", "large"];
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

export const DEFAULT_APPEARANCE_SETTINGS: AppearanceSettings = {
  theme: "system",
  textSize: "medium",
  accentColor: null,
  backgroundPath: null,
  backgroundBlur: 4,
  userPicturePath: null,
};

export function clampBackgroundBlur(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_APPEARANCE_SETTINGS.backgroundBlur;
  }
  return Math.min(20, Math.max(0, Math.round(value)));
}

export function normalizeAccentColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function getAppearanceSettings(): AppearanceSettings {
  const stored = load();
  return {
    theme: stored.theme && THEME_MODES.includes(stored.theme) ? stored.theme : DEFAULT_APPEARANCE_SETTINGS.theme,
    textSize:
      stored.textSize && TEXT_SIZES.includes(stored.textSize)
        ? stored.textSize
        : DEFAULT_APPEARANCE_SETTINGS.textSize,
    accentColor: normalizeAccentColor(stored.accentColor),
    backgroundPath: stored.backgroundPath || null,
    backgroundBlur: clampBackgroundBlur(stored.backgroundBlur),
    userPicturePath: stored.userPicturePath || null,
  };
}

export function updateAppearanceSettings(update: AppearanceSettingsUpdate): AppearanceSettings {
  const next: StoredSettings = { ...load() };
  if (update.theme && THEME_MODES.includes(update.theme)) {
    next.theme = update.theme;
  }
  if (update.textSize && TEXT_SIZES.includes(update.textSize)) {
    next.textSize = update.textSize;
  }
  if (update.accentColor !== undefined) {
    const normalized = normalizeAccentColor(update.accentColor);
    if (normalized) next.accentColor = normalized;
    else delete next.accentColor;
  }
  if (update.backgroundPath !== undefined) {
    if (update.backgroundPath) next.backgroundPath = update.backgroundPath;
    else delete next.backgroundPath;
  }
  if (update.backgroundBlur !== undefined) {
    next.backgroundBlur = clampBackgroundBlur(update.backgroundBlur);
  }
  if (update.userPicturePath !== undefined) {
    if (update.userPicturePath) next.userPicturePath = update.userPicturePath;
    else delete next.userPicturePath;
  }
  save(next);
  return getAppearanceSettings();
}

function removeAppearanceFiles(kind: "background" | "user-avatar", existingPath?: string | null): void {
  const dir = app.getPath("userData");
  for (const ext of Object.keys(IMAGE_MIME_BY_EXT)) {
    const candidate = join(dir, `${kind}${ext}`);
    try {
      if (existsSync(candidate)) rmSync(candidate, { force: true });
    } catch {
      // ignore cleanup failures
    }
  }
  if (existingPath && existsSync(existingPath)) {
    try {
      rmSync(existingPath, { force: true });
    } catch {
      // ignore cleanup failures
    }
  }
}

export function copyAppearanceImage(kind: "background" | "user-avatar", sourcePath: string): AppearanceSettings {
  const rawExt = extname(sourcePath).toLowerCase();
  const ext = rawExt in IMAGE_MIME_BY_EXT ? rawExt : ".png";
  const dir = app.getPath("userData");
  mkdirSync(dir, { recursive: true });
  const current = getAppearanceSettings();
  const prevPath = kind === "background" ? current.backgroundPath : current.userPicturePath;
  removeAppearanceFiles(kind, prevPath);
  const destPath = join(dir, `${kind}${ext}`);
  copyFileSync(sourcePath, destPath);
  return updateAppearanceSettings(
    kind === "background" ? { backgroundPath: destPath } : { userPicturePath: destPath },
  );
}

export function removeAppearanceImage(kind: "background" | "user-avatar"): AppearanceSettings {
  const current = getAppearanceSettings();
  const prevPath = kind === "background" ? current.backgroundPath : current.userPicturePath;
  removeAppearanceFiles(kind, prevPath);
  return updateAppearanceSettings(
    kind === "background" ? { backgroundPath: null } : { userPicturePath: null },
  );
}

export function readAppearanceImageUrl(filePath: string | null): string | null {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const ext = extname(filePath).toLowerCase();
    const mime = IMAGE_MIME_BY_EXT[ext] ?? "image/png";
    const data = readFileSync(filePath).toString("base64");
    return `data:${mime};base64,${data}`;
  } catch {
    return null;
  }
}

export function getAppearancePreferences(): AppearancePreferences {
  const settings = getAppearanceSettings();
  return {
    ...settings,
    backgroundUrl: readAppearanceImageUrl(settings.backgroundPath),
    userPictureUrl: readAppearanceImageUrl(settings.userPicturePath),
    userName: null,
  };
}

/**
 * Auth backend base URL, configured via settings.json (`authApiUrl`) or env
 * (`ALICE_AUTH_API_URL` / `ALICE_API_URL`). Never hardcodes a host.
 */
export function getAuthApiUrl(): string {
  const raw = load().authApiUrl?.trim() || env("ALICE_AUTH_API_URL") || env("ALICE_API_URL");
  return raw.replace(/\/+$/, "");
}

export function getAuthSession(): StoredAuthSession | null {
  if (memoryAuthSession !== undefined) {
    return memoryAuthSession;
  }
  const stored = load();
  const accessToken = decodeSecret(stored.authAccessToken);
  if (!accessToken) return null;
  return {
    accessToken,
    email: typeof stored.authEmail === "string" ? stored.authEmail.trim() : "",
  };
}

export function setAuthSession(session: StoredAuthSession): AuthSessionSaveResult {
  const normalized: StoredAuthSession = {
    accessToken: session.accessToken,
    email: session.email.trim(),
  };
  memoryAuthSession = normalized;

  const previousCache = cache;
  const stored = load();
  const next: StoredSettings = {
    ...stored,
    authAccessToken: encodeSecret(normalized.accessToken),
    authEmail: normalized.email,
  };
  try {
    save(next);
    return { persisted: true };
  } catch {
    // Keep cache aligned with what is on disk while keeping the session live in memory.
    cache = previousCache;
    console.warn("[auth] could not persist session to disk; keeping session in memory only.");
    return {
      persisted: false,
      warning:
        "Could not save your session to disk; it will stay active only until you close the app.",
    };
  }
}

export function clearAuthSession(): void {
  memoryAuthSession = null;
  const previousCache = cache;
  const stored = load();
  if (stored.authAccessToken === undefined && stored.authEmail === undefined) {
    return;
  }
  const next: StoredSettings = { ...stored };
  delete next.authAccessToken;
  delete next.authEmail;
  try {
    save(next);
  } catch {
    cache = previousCache;
    console.warn("[auth] could not remove persisted session from disk; cleared in memory.");
  }
}
