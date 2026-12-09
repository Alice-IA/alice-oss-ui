import { createHash } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, Notification, shell } from "electron";
import type { AppEvent, AppRequests, LoginItemStatus } from "./types.js";
import {
  applyPermissionMode,
  archiveConversation,
  createAgent,
  deleteAgent,
  getAgent,
  getConnection,
  getConversationSystem,
  listAgents,
  listArchivedConversations,
  listConversations,
  listConversationsFirstPage,
  loadHistory,
  reconnect,
  renameConversation,
  respondApproval,
  restoreConversation,
  sendMessage,
  stopTurn,
  updateAgent,
} from "./libs/runtime.js";
import {
  deleteMemoryFile,
  listMemory,
  listMemoryActivity,
  listMemoryHistory,
  readAgentAvatar,
  readMemoryCommitDiff,
  readMemoryFile,
  readMemoryFileAt,
  writeMemoryFile,
} from "./libs/memory.js";
import {
  deleteAgentSecret,
  getReflectionSettings,
  getToolsetPreference,
  listAgentSecrets,
  setAgentSecret,
  setReflectionSettings,
  updateToolsetPreference,
} from "./libs/agent-settings.js";
import { listDirectory, readBinaryFile, readTextFile } from "./libs/files.js";
import { connectProvider, disconnectProvider, listModels, listProviders } from "./libs/providers.js";
import {
  copyAppearanceImage,
  deleteSavedConnection,
  getAppearancePreferences,
  getConversationCwd,
  getGeneralSettings,
  getSettings,
  listSavedConnections,
  load,
  removeAppearanceImage,
  save,
  saveCurrentConnection,
  switchSavedConnection,
  updateAppearanceSettings,
  updateGeneralSettings,
  updateSettings,
} from "./libs/settings.js";
import { getAllConversationEnvs, getConversationEnv, listComputers, setConversationEnv } from "./libs/env.js";
import { agentRailStatus } from "./libs/agent-status.js";
import { listMonitors } from "./libs/monitors.js";
import {
  attachComposioToAgent,
  cancelComposioConnect,
  connectComposioToolkit,
  getComposioSessionState,
  listComposioConnectedAccounts,
  listComposioToolkits,
  setComposioMasterEnabled,
  testComposioConnection,
  toggleComposioToolkit,
} from "./libs/composio.js";
import {
  buildCustomMcpEntry,
  getLettaSettingsPath,
  readAgentMcpServers,
  writeAgentMcpServer,
} from "./libs/letta-settings.js";
import { intakeFiles, intakeImageBuffers } from "./libs/attachments.js";
import {
  createSchedule,
  createScheduleConversation,
  deleteSchedule,
  listScheduleRuns,
  listSchedules,
  pauseSchedule,
  resumeSchedule,
  schedulesByConversation,
  triggerSchedule,
  updateSchedule,
} from "./libs/schedules.js";
import {
  clearBrowseCache,
  getDefaultDirectory,
  listRemoteDirectory,
} from "./libs/remote-browse.js";
import {
  adoptOrSpawn,
  handoverState,
  onAdoptionChange,
  onHandoverChange,
  onRemoteAuthChange,
  remoteAuthState,
  defaultRemoteEnvName,
  ensureRemoteEnv,
  remoteAdoptionState,
  remoteEnvState,
  shutdownAdoption,
  stopRemoteEnv,
} from "./libs/remote-env.js";
import {
  cancelSkillInstall,
  deleteSkill,
  getAvailableSkills,
  installSkillFromGitHub,
  listSkillCollection,
  listSkills,
  skillDisable,
  skillEnable,
  subscribeAvailableSkills,
  syncDeviceStatus,
} from "./libs/skills.js";
import { describeError } from "./libs/transcript.js";
import {
  authLogin,
  authLogout,
  checkAuthSession,
  isAuthSessionVerified,
  redactAuthSecrets,
} from "./libs/auth.js";
import { validateEventFrame } from "./util.js";

type Handlers = {
  [K in keyof AppRequests]: (
    ...args: Parameters<AppRequests[K]>
  ) => ReturnType<AppRequests[K]> | Promise<ReturnType<AppRequests[K]>>;
};

const agentNames = new Map<string, string>();
const conversationAgents = new Map<string, string>();

function cacheAgent(agent: { id?: string; name?: string } | null | undefined): void {
  if (agent?.id && agent?.name) agentNames.set(agent.id, agent.name);
}

function cacheConversation(conv: { id?: string; agentId?: string } | null | undefined): void {
  if (conv?.id && conv?.agentId) conversationAgents.set(conv.id, conv.agentId);
}

export function broadcast(event: AppEvent): void {
  if (event.type === "turn.started" && event.agentId) {
    conversationAgents.set(event.conversationId, event.agentId);
  } else if (event.type === "approval.requested" && event.agentId) {
    conversationAgents.set(event.conversationId, event.agentId);
  } else if (event.type === "conversation.updated") {
    cacheConversation(event.conversation);
  }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send("app:event", event);
  }
  showOsNotification(event);
}

/**
 * OS notifications for attention-worthy events: approvals requested, turns
 * finished or failed. Skipped when a window is focused (the user is already
 * looking at the app) and when disabled in settings.
 */
function showOsNotification(event: AppEvent): void {
  try {
    const focused = BrowserWindow.getAllWindows().some((window) => window.isFocused() && !window.isDestroyed());
    if (focused) return;
    if (!getGeneralSettings().osNotifications) return;
    if (event.type === "approval.requested") {
      const title = `Approval needed: ${event.request.toolName}`;
      new Notification({ title, body: "The agent is waiting for your decision." }).show();
    } else if (event.type === "turn.finished") {
      const agentId = conversationAgents.get(event.conversationId);
      const agentName = agentId ? agentNames.get(agentId) : undefined;
      new Notification({
        title: agentName || "Alice",
        body: "Response ready",
      }).show();
    }
  } catch {
    // Notification unavailable (headless) — no-op
  }
}

const IMAGE_EXTENSIONS_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

async function openImageAttachment(input: {
  data: string;
  mediaType: string;
  name?: string;
}): Promise<void> {
  if (!input?.data || typeof input.data !== "string") {
    throw new Error("Image data is missing.");
  }
  const ext = IMAGE_EXTENSIONS_BY_MIME[input.mediaType.toLowerCase()] ?? "jpg";
  const safeBase =
    basename(input.name || "image")
      .replace(/\.[^.]+$/, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "image";
  const hash = createHash("sha256").update(input.data).digest("hex").slice(0, 12);
  const dir = join(tmpdir(), "alice-attachments");
  mkdirSync(dir, { recursive: true });
  const filePath = join(dir, `${safeBase}-${hash}.${ext}`);
  if (!existsSync(filePath)) {
    writeFileSync(filePath, Buffer.from(input.data, "base64"));
  }
  const err = await shell.openPath(filePath);
  if (err) throw new Error(err);
}

async function pickImageFile(): Promise<string | null> {
  const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const result = await dialog.showOpenDialog(window, {
    properties: ["openFile"],
    filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
  });
  return result.canceled ? null : (result.filePaths[0] ?? null);
}

const PUBLIC_IPC_METHODS = new Set<keyof AppRequests>([
  "checkAuthSession",
  "authLogin",
  "authLogout",
  "getAppearancePreferences",
]);

const handlers: Handlers = {
  checkAuthSession: () => checkAuthSession(),
  authLogin: (input) => authLogin(input),
  authLogout: async () => {
    shutdownAdoption();
    stopRemoteEnv();
    await authLogout();
  },
  getSettings,
  listComputers: () => listComputers(),
  getConversationEnv,
  getAllConversationEnvs,
  setConversationEnv: (input) => setConversationEnv(input.conversationId, input.selector),
  agentRailStatus: (input) => agentRailStatus(input.agentId),
  listMonitors: (input) => listMonitors(input.conversationId),
  getConversationSystem: (conversationId) => getConversationSystem(conversationId),
  testComposioConnection: (input) => testComposioConnection(input?.apiKey),
  listComposioToolkits: (input) => listComposioToolkits(input),
  listComposioConnectedAccounts: (agentId) => listComposioConnectedAccounts(agentId),
  getComposioSessionState: (agentId) => getComposioSessionState(agentId),
  toggleComposioToolkit: (input) =>
    toggleComposioToolkit(input.agentId, input.toolkitSlug, input.enabled),
  setComposioMasterEnabled: (input) => setComposioMasterEnabled(input.agentId, input.enabled),
  connectComposioToolkit: (input) =>
    connectComposioToolkit(input.agentId, input.toolkitSlug, input.toolkit),
  cancelComposioConnect: (agentId) => cancelComposioConnect(agentId),
  attachComposioToAgent: (agentId) => attachComposioToAgent(agentId),
  listAgentMcpServers: (agentId) => readAgentMcpServers(agentId),
  addCustomMcpServer: (input) =>
    writeAgentMcpServer(input.agentId, buildCustomMcpEntry(input.server), getLettaSettingsPath()),
  getAgentLayout: () => ({ order: load().agentOrder ?? [], pinned: load().pinnedAgents ?? [] }),
  setAgentLayout: (input) => {
    save({ ...load(), agentOrder: input.order, pinnedAgents: input.pinned });
    return { order: input.order, pinned: input.pinned };
  },
  getExecutionMode: () => load().executionMode ?? "local",
  getRemoteEnvName: () => load().remoteEnvName ?? "",
  listRemoteDirectory: (input) => listRemoteDirectory(input.selector, input.path),
  clearBrowseCache: () => clearBrowseCache(),
  getPinnedConversations: () => load().pinnedConversations ?? [],
  getConversationIcons: () => load().conversationIcons ?? {},
  getReadCursors: () => load().readCursors ?? {},
  getOsNotifications: () => getGeneralSettings().osNotifications,
  setOsNotifications: (input) => updateGeneralSettings({ osNotifications: input.enabled }).osNotifications,
  getGeneralPreferences: () => {
    const settings = getGeneralSettings();
    const loginItem = loginItemBridge.getLoginItemStatus();
    return {
      ...settings,
      startAtLogin: loginItem.supported ? loginItem.openAtLogin : false,
      loginItem,
      appVersion: app.getVersion(),
    };
  },
  updateGeneralPreferences: (update) => {
    const { startAtLogin, ...rest } = update;
    let settings = updateGeneralSettings(rest);
    let loginItem = loginItemBridge.getLoginItemStatus();
    if (typeof startAtLogin === "boolean") {
      loginItem = loginItemBridge.setLoginItemEnabled(startAtLogin);
      settings = updateGeneralSettings({
        startAtLogin: loginItem.supported ? loginItem.openAtLogin : false,
      });
    }
    return {
      ...settings,
      startAtLogin: loginItem.supported ? loginItem.openAtLogin : false,
      loginItem,
      appVersion: app.getVersion(),
    };
  },
  getAppearancePreferences: () => getAppearancePreferences(),
  updateAppearancePreferences: (update) => {
    const next = updateAppearanceSettings(update);
    if (update.theme) nativeTheme.themeSource = next.theme;
    return getAppearancePreferences();
  },
  pickBackgroundImage: async () => {
    const file = await pickImageFile();
    if (file) copyAppearanceImage("background", file);
    return getAppearancePreferences();
  },
  removeBackgroundImage: () => {
    removeAppearanceImage("background");
    return getAppearancePreferences();
  },
  pickUserPicture: async () => {
    const file = await pickImageFile();
    if (file) copyAppearanceImage("user-avatar", file);
    return getAppearancePreferences();
  },
  removeUserPicture: () => {
    removeAppearanceImage("user-avatar");
    return getAppearancePreferences();
  },
  markAllConversationsRead: (input) => {
    // Bulk: set the cursor for every listed conversation to its updatedAt
    // (or now) — one settings write.
    const stored = load();
    const readCursors = { ...(stored.readCursors ?? {}) };
    for (const item of input.items) readCursors[item.conversationId] = item.updatedAt;
    save({ ...stored, readCursors });
    return readCursors;
  },
  markConversationRead: (input) => {
    const stored = load();
    const readCursors = { ...(stored.readCursors ?? {}) };
    readCursors[input.conversationId] = input.updatedAt;
    save({ ...stored, readCursors });
    return readCursors;
  },
  togglePinnedConversation: (input) => {
    const stored = load();
    const pins = new Set(stored.pinnedConversations ?? []);
    if (pins.has(input.conversationId)) pins.delete(input.conversationId);
    else pins.add(input.conversationId);
    const next = [...pins];
    save({ ...stored, pinnedConversations: next });
    return next;
  },
  setConversationIcon: (input) => {
    const stored = load();
    const icons = { ...(stored.conversationIcons ?? {}) };
    const trimmed = typeof input.icon === "string" ? input.icon.trim() : "";
    if (trimmed) icons[input.conversationId] = trimmed;
    else delete icons[input.conversationId];
    save({ ...stored, conversationIcons: icons });
    return icons;
  },
  getDefaultDirectory: (input) =>
    getDefaultDirectory(input.selector),
  getTargetFolder: (input) => {
    const stored = load();
    const key = input.targetKey;
    return stored.targetFolders?.[key] ?? null;
  },
  setTargetFolder: (input) => {
    const stored = load();
    const targetFolders = { ...(stored.targetFolders ?? {}) };
    if (input.folder) targetFolders[input.targetKey] = input.folder;
    else delete targetFolders[input.targetKey];
    save({ ...stored, targetFolders });
    return input.folder ?? null;
  },
  getConversationCwd: (conversationId) => getConversationCwd(conversationId),
  setRemoteEnvName: (input) => {
    const stored = load();
    save({ ...stored, remoteEnvName: input.name.trim() || defaultRemoteEnvName() });
    // A renamed registration restarts so the new name takes effect cleanly.
    stopRemoteEnv();
    if ((load().executionMode ?? "local") === "remote-env") {
      ensureRemoteEnv({
        ...(stored.apiKey && !stored.apiKey.startsWith("enc:") ? { LETTA_API_KEY: stored.apiKey } : {}),
      });
    }
    return load().remoteEnvName ?? "";
  },
  setExecutionMode: (mode) => {
    const stored = load();
    save({ ...stored, executionMode: mode });
    if (mode === "remote-env") {
      const config = { ...stored };
      ensureRemoteEnv({
        ...(config.apiKey ? { LETTA_API_KEY: decodeStoredSecret(config.apiKey) } : {}),
      });
    }
    if (mode !== "remote-env") {
      shutdownAdoption();
      stopRemoteEnv();
    }
    void reconnect();
    return mode;
  },
  getRemoteAdoption: () => remoteAdoptionState(),
  getRemoteHandover: () => handoverState(),
  getRemoteAuth: () => remoteAuthState(),
  openRemoteAuthUrl: (input) => {
    if (input.url && /^https:\/\//.test(input.url)) void shell.openExternal(input.url);
    return true;
  },
  adoptRemoteEnv: async () => {
    const { getConnectionConfig } = await import("./libs/settings.js");
    const config = getConnectionConfig();
    const { LettaAgentClient } = await import("@letta-ai/letta-agent-sdk");
    const cloud = new LettaAgentClient({
      backend: "cloud",
      ...(config.apiKey ? { apiKey: config.apiKey } : {}),
      ...(config.apiBaseUrl ? { apiBaseUrl: config.apiBaseUrl } : {}),
    });
    return adoptOrSpawn(cloud, {
      ...(config.apiKey ? { LETTA_API_KEY: config.apiKey } : {}),
    });
  },
  getRemoteEnvStatus: () => remoteEnvStatusSafe(),
  listSavedConnections,
  saveCurrentConnection,
  switchSavedConnection: (input) => {
    const result = switchSavedConnection(input.id);
    void reconnect();
    return result;
  },
  deleteSavedConnection: (input) => deleteSavedConnection(input.id),
  updateSettings: (update) => {
    const { connectionChanged } = updateSettings(update);
    if (update.permissionMode) applyPermissionMode();
    // The renderer follows the reconnect through `connection` events.
    if (connectionChanged) void reconnect();
    return getSettings();
  },
  getConnection,
  reconnect,
  listAgents: async () => {
    const agents = await listAgents();
    for (const agent of agents) cacheAgent(agent);
    return agents;
  },
  createAgent: async (input) => {
    const agent = await createAgent(input);
    cacheAgent(agent);
    return agent;
  },
  getAgent: async (agentId) => {
    const agent = await getAgent(agentId);
    cacheAgent(agent);
    return agent;
  },
  updateAgent: async (agentId, update) => {
    const agent = await updateAgent(agentId, update);
    cacheAgent(agent);
    return agent;
  },
  deleteAgent,
  getAgentAvatar: (agentId) => readAgentAvatar(agentId),
  getToolsetPreference: (input) => getToolsetPreference(input),
  updateToolsetPreference: (input) => updateToolsetPreference(input),
  listAgentSecrets: (agentId) => listAgentSecrets(agentId),
  setAgentSecret: (input) => setAgentSecret(input),
  deleteAgentSecret: (input) => deleteAgentSecret(input),
  getReflectionSettings: (input) => getReflectionSettings(input),
  setReflectionSettings: (input) => setReflectionSettings(input),
  listModels,
  listProviders,
  connectProvider,
  disconnectProvider,
  listMemory,
  readMemoryFile,
  writeMemoryFile,
  deleteMemoryFile,
  listMemoryHistory,
  listMemoryActivity,
  readMemoryCommitDiff,
  readMemoryFileAt,
  listSkills,
  deleteSkill,
  listSkillCollection: (forceRefresh) => listSkillCollection(forceRefresh),
  installSkillFromGitHub: (input) =>
    installSkillFromGitHub(input, (progress) =>
      broadcast({ type: "skills.install_progress", ...progress }),
    ),
  cancelSkillInstall,
  getAvailableSkills,
  syncDeviceStatus: (input) => syncDeviceStatus(input),
  skillEnable: (skillPath) => skillEnable(skillPath),
  skillDisable: (name) => skillDisable(name),
  listDirectory: (path, options) => listDirectory(path, options),
  readTextFile: (path) => readTextFile(path),
  readBinaryFile: (path) => readBinaryFile(path),
  listConversations: async (agentId) => {
    const convs = await listConversations(agentId);
    for (const conv of convs) cacheConversation(conv);
    return convs;
  },
  listConversationsFirstPage: async (input) => {
    const convs = await listConversationsFirstPage(input);
    for (const conv of convs) cacheConversation(conv);
    return convs;
  },
  listArchivedConversations,
  loadHistory,
  renameConversation,
  archiveConversation,
  restoreConversation,
  sendMessage,
  stopTurn,
  respondApproval,
  openImageAttachment,
  schedulesByConversation: (input) => schedulesByConversation(input.agentId),
  listSchedules: (input) => listSchedules(input.agentId),
  createSchedule: (input) => createSchedule(input),
  listScheduleRuns: (input) =>
    listScheduleRuns(input.taskId, { limit: input.limit, offset: input.offset }),
  updateSchedule: (input) => updateSchedule(input),
  createScheduleConversation: (input) => createScheduleConversation(input),
  pauseSchedule: (input) => pauseSchedule(input.taskId),
  resumeSchedule: (input) => resumeSchedule(input.taskId),
  deleteSchedule: (input) => deleteSchedule(input.taskId),
  triggerSchedule: (input) => triggerSchedule(input.taskId),
  selectImages: async (input) => {
    if (input?.pastedImages) {
      return intakeImageBuffers(input.pastedImages, input.existingCount ?? 0);
    }
    const documentExtensions = [
      "pdf", "txt", "md", "csv", "json", "ts", "tsx", "js", "jsx", "py",
      "mjs", "cjs", "mts", "cts", "yaml", "yml", "toml", "xml", "html", "htm",
      "css", "scss", "less", "sql", "sh", "bash", "zsh", "ps1", "bat", "cmd",
      "rs", "go", "java", "kt", "swift", "c", "cpp", "cc", "h", "hpp", "cs",
      "rb", "php", "r", "lua", "pl", "ex", "exs", "vue", "svelte", "astro",
      "mdx", "rst", "tex", "org", "ini", "cfg", "conf", "env", "log", "tsv",
      "jsonl", "ndjson", "graphql", "gql", "proto",
    ];
    const imageExtensions = ["png", "jpg", "jpeg", "webp", "gif"];
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(window, {
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Supported Files", extensions: [...imageExtensions, ...documentExtensions] },
        { name: "Images", extensions: imageExtensions },
        { name: "Documents & Text", extensions: documentExtensions },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (result.canceled) return { attachments: [], files: [], skipped: [] };
    return intakeFiles(result.filePaths, input?.existingCount ?? 0);
  },
  selectDirectory: async () => {
    const window = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const result = await dialog.showOpenDialog(window, {
      properties: ["openDirectory", "createDirectory"],
    });
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },
};

function decodeStoredSecret(encoded: string | undefined): string | undefined {
  if (!encoded) return undefined;
  // settings stores enc:-prefixed safeStorage blobs; the plain fallback is used as-is.
  return encoded.startsWith("enc:") ? undefined : encoded;
}

function remoteEnvStatusSafe() {
  const s = remoteEnvState();
  return { running: s.running, effectiveName: s.effectiveName, connectionId: s.connectionId };
}

type LoginItemBridge = {
  getLoginItemStatus: () => LoginItemStatus;
  setLoginItemEnabled: (enabled: boolean) => LoginItemStatus;
};

let loginItemBridge: LoginItemBridge = {
  getLoginItemStatus: () => ({
    openAtLogin: false,
    supported: false,
    reason: "Start at login is unavailable.",
  }),
  setLoginItemEnabled: () => ({
    openAtLogin: false,
    supported: false,
    reason: "Start at login is unavailable.",
  }),
};

export function registerIpc(options?: { loginItem?: LoginItemBridge }): void {
  if (options?.loginItem) loginItemBridge = options.loginItem;
  onRemoteAuthChange((auth) => broadcast({ type: "remote_auth", auth }));
  onAdoptionChange((adoption) => broadcast({ type: "remote_adoption", adoption }));
  onHandoverChange((handover) => broadcast({ type: "remote_handover", handover }));
  subscribeAvailableSkills((skills) => broadcast({ type: "skills.updated", skills }));
  ipcMain.on("app:getAppearanceSync", (event) => {
    try {
      validateEventFrame(event.senderFrame);
      event.returnValue = getAppearancePreferences();
    } catch {
      event.returnValue = null;
    }
  });
  for (const [name, handler] of Object.entries(handlers)) {
    const methodName = name as keyof AppRequests;
    ipcMain.handle(`app:${name}`, async (event, ...args: unknown[]) => {
      // Errors cross the bridge as data so the renderer sees the real message
      // instead of Electron's "Error invoking remote method" wrapper.
      try {
        validateEventFrame(event.senderFrame);
        if (!PUBLIC_IPC_METHODS.has(methodName) && !isAuthSessionVerified()) {
          throw new Error("Authentication required.");
        }
        const value = await (handler as (...input: unknown[]) => unknown)(...args);
        return { ok: true, value };
      } catch (error) {
        return { ok: false, error: redactAuthSecrets(describeError(error)) };
      }
    });
  }
}
