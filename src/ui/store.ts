import { create } from "zustand";
import {
  DEFAULT_APPEARANCE_PREFERENCES,
  applyAppearanceToDocument,
  readCachedAppearance,
  writeCachedAppearance,
} from "./lib/appearance";
import { classifyFilePath, imageMimeType, isUtf8DecodeError } from "./lib/files";
import { mergeHistory, mergeTail, optimisticUserRow, rowIdentity, upsertRows } from "./lib/rows";
import type {
  AgentMcpServerSummary,
  AgentSummary,
  AgentUpdate,
  AppEvent,
  AppearancePreferences,
  AppearanceSettingsUpdate,
  AppSettings,
  ApprovalDecision,
  AvailableSkill,
  CollectionSkill,
  ComposioConnectedAccount,
  ComposioSessionState,
  ComposioToolkit,
  ComputerSelectorField,
  ComputerSummary,
  ApprovalRequest,
  ChatRow,
  ChatTextRow,
  ConnectionState,
  ConversationSummary,
  ConversationSystemSnapshot,
  CustomMcpServerInput,
  GeneralPreferences,
  GeneralSettingsUpdate,
  InstalledSkill,
  MemoryActivityCommit,
  MemoryFile,
  MemoryGraph,
  ModelOption,
  ProviderSummary,
  SettingsUpdate,
  SkillInstallResult,
} from "./types";

const api = window.bridge;
const avatarRequests = new Map<string, Promise<string | null>>();

/**
 * The effective execution environment for the active conversation:
 * "local-app" (private app server), "sandbox", or a computer descriptor.
 * Explicit pick wins; otherwise the execution-mode default applies.
 */
// Return values must be referentially STABLE across calls — useSyncExternalStore
// re-renders on every new object reference (getSnapshot caching contract).
// So: strings/null only; the deviceId itself is read separately where needed.
export function selectEffectiveEnvironment(state: {
  activeId: string | null;
  envOverrides: Record<string, ComputerSelectorField | null>;
  executionMode: "local" | "remote-env" | "cloud-only";
}): "local-app" | "sandbox" | "remote" {
  const key = state.activeId ?? NEW_CHAT;
  const override = key in state.envOverrides ? state.envOverrides[key] : undefined;
  if (override === null) return "sandbox";
  if (override !== undefined) return "remote"; // any explicit selector
  // No explicit pick: the mode default IS the effective environment.
  // remote-env mode's whole point is "this computer's registration" — its
  // default target is remote (the adopted/owned machine), NOT sandbox.
  // Sandbox is the default only in cloud-only mode.
  if (state.executionMode === "local") return "local-app";
  if (state.executionMode === "remote-env") return "remote";
  return "sandbox";
}

function labelForComputer(
  selector: ComputerSelectorField,
  computers: ComputerSummary[],
): string {
  const byDevice = new Map(
    computers.map((computer) => [JSON.stringify({ deviceId: computer.deviceId }), computer.name]),
  );
  const key = JSON.stringify(selector);
  const asName =
    typeof selector === "string" ? selector : selector && "name" in selector ? selector.name : null;
  return byDevice.get(key) ?? asName ?? "the selected computer";
}

/** Key for the chat that has not been sent yet. */
export const NEW_CHAT = "new";
const HISTORY_PAGE = 100;
/** Small tail pulled when checking for messages written by another client. */
const TAIL_PAGE = 30;
const AGENT_REFRESH_MS = 20_000;
const historyGeneration = new Map<string, number>();
const lastTailRefreshError = new Map<string, string>();
const lastAgentRefreshAt = new Map<string, number>();

export type ChatState = {
  rows: ChatRow[];
  loaded: boolean;
  loading: boolean;
  hasMore: boolean;
  limit: number;
  running: boolean;
  activity: string | null;
  error: string | null;
  approvals: ApprovalRequest[];
};

export type MemoryState = {
  loading: boolean;
  error: string | null;
  /** False for agents that do not use file-based memory. */
  enabled: boolean;
  files: MemoryFile[];
  graph: MemoryGraph;
};

export type MemoryActivityState = {
  loading: boolean;
  loaded: boolean;
  error: string | null;
  commits: MemoryActivityCommit[];
};

const EMPTY_MEMORY_GRAPH: MemoryGraph = { nodes: [], edges: [] };

export type FolderChildrenState = {
  folders: string[];
  files: string[];
  hasMore: boolean;
  total?: number;
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
};

export type FilesRootState = {
  expanded: Record<string, boolean>;
  children: Record<string, FolderChildrenState>;
  selectedFile: string | null;
  fileKind: "text" | "image" | "binary" | null;
  fileContent: string | null;
  fileLoading: boolean;
  fileError: string | null;
};

export const EMPTY_FILES_ROOT: FilesRootState = {
  expanded: {},
  children: {},
  selectedFile: null,
  fileKind: null,
  fileContent: null,
  fileLoading: false,
  fileError: null,
};

export type AuthStatus = "checking" | "unauthenticated" | "authenticated" | "network_error";

export type SettingsTab =
  | "general"
  | "appearance"
  | "connection"
  | "providers"
  | "backups"
  | "mods"
  | "intentions"
  | "diagnostics"
  | "about";

const DEFAULT_GENERAL_PREFERENCES: GeneralPreferences = {
  showReasoning: true,
  showToolExecutions: true,
  showContextGauge: true,
  keepRunningInTray: true,
  osNotifications: true,
  startAtLogin: false,
  loginItem: { openAtLogin: false, supported: true },
  appVersion: "",
};

const EMPTY_CHAT: ChatState = {
  rows: [],
  loaded: false,
  loading: false,
  hasMore: false,
  limit: HISTORY_PAGE,
  running: false,
  activity: null,
  error: null,
  approvals: [],
};

type AppState = {
  /** Entry-guard auth state. The accessToken never enters renderer state. */
  authStatus: AuthStatus;
  authEmail: string | null;
  authNetworkError: string | null;
  settings: AppSettings | null;
  connection: ConnectionState | null;
  agents: AgentSummary[];
  agentsLoaded: boolean;
  agentId: string | null;
  models: ModelOption[];
  /** App execution mode (what runs locally) — shared so every surface
   * (environment chip, pickers) reacts to Settings changes instantly. */
  executionMode: "local" | "remote-env" | "cloud-only";
  /** Working folder PER conversation PER environment (sandbox|deviceId).
   * Key: `${conversationKey}|${targetKey}` — switching environment switches
   * the effective folder instead of leaking one target's path to another. */
  envCwdOverrides: Record<string, string>;
  /** The spawn's OAuth device-flow state (remote-env mode sign-in). */
  /** Pinned conversation ids — sorted first in the sidebar. */
  pinnedConversations: string[];
  /** conversationId -> custom icon ("icon:<name>") or an emoji character. */
  conversationIcons: Record<string, string>;
  /** conversationId -> last-seen updatedAt; newer rows render unread. */
  readCursors: Record<string, number>;
  /** Per-agent read floor (ms) — when the agent's visible list has no
   *  unread rows, the floor advances: rail unread uses max(cursor, floor). */
  agentReadFloors: Record<string, number>;
  /** conversationId -> agentId, built from every loaded list + rail polls —
   *  lets turn events (which lack agentId) resolve cross-agent signals. */
  conversationAgentIndex: Record<string, string>;
  /** Conversations with a live turn — cross-agent working signal. */
  runningConversations: Set<string>;
  /** Per-agent latest activity ms — bumped by conversation.updated for ANY
   *  agent (not just selected). The unselected-unread signal derives from
   *  this live, with the 30s poll as cron-only backstop. */
  agentActivity: Record<string, number>;
  /** conversationId -> attached schedules (the monitor badge source). */
  monitorSchedules: Record<string, Array<{ id: string; name: string; status?: string }>>;
  /** conversationId -> latest reported token usage. */
  conversationUsage: Record<
    string,
    {
      contextTokens: number | null;
      promptTokens: number | null;
      completionTokens: number | null;
    }
  >;
  /** conversationId -> latest reported system/init snapshot. */
  conversationSystem: Record<string, ConversationSystemSnapshot>;
  agentMcpServers: Record<string, AgentMcpServerSummary[]>;
  composioAccounts: Record<string, ComposioConnectedAccount[]>;
  composioExpiredAccounts: Record<string, ComposioConnectedAccount[]>;
  composioSessionState: Record<string, ComposioSessionState>;
  composioEnabledToolkits: Record<string, string[]>;
  composioToggleBusy: Record<string, boolean>;
  connectorsLoading: boolean;
  connectorsError: string | null;
  composioToolkits: ComposioToolkit[];
  composioNextCursor: string | null;
  composioTotalItems: number;
  composioSearch: string;
  composioToolkitsLoading: boolean;
  composioToolkitsError: string | null;
  composioConnectState:
    | { status: "idle" }
    | { status: "waiting"; toolkitSlug: string; toolkitName?: string }
    | { status: "done"; toolkitSlug: string; restartRequired: boolean }
    | { status: "error"; error: string };
  /** Handover lifecycle: disconnect detected → switching → stable. */
  remoteHandover: { phase: "stable" } | { phase: "switching"; since: number; reason: string };
  /** Live adoption state (owned vs adopted registration) — event-driven. */
  remoteAdoption:
    | { kind: "none" }
    | { kind: "adopted"; connectionId: string; name: string; deviceId: string }
    | { kind: "owned"; connectionId: string; name: string; deviceId: string };
  remoteAuth:
    | { status: "idle"; reason?: string }
    | { status: "pending"; url: string | null; userCode: string | null; reason: string }
    | { status: "done" }
    | { status: "failed"; error: string | null; reason: string };
  computers: ComputerSummary[];
  computersLoading: boolean;
  computersError: string | null;
  envOverrides: Record<string, ComputerSelectorField | null>;
  /** null until loaded, or when the backend manages providers itself. */
  providers: ProviderSummary[] | null;
  /** What the main area shows for the selected agent. */
  view:
    | "chat"
    | "memory"
    | "schedules"
    | "archived"
    | "skills"
    | "files"
    | "connectors"
    | "agentSettings"
    | "settings";
  agentSettingsReturnView:
    | "chat"
    | "memory"
    | "schedules"
    | "archived"
    | "skills"
    | "files"
    | "connectors";
  settingsReturnView:
    | "chat"
    | "memory"
    | "schedules"
    | "archived"
    | "skills"
    | "files"
    | "connectors"
    | "agentSettings";
  generalPreferences: GeneralPreferences;
  agentAvatars: Record<string, string | null>;
  schedulesFromChat: boolean;
  memory: MemoryState | null;
  memoryActivityByAgent: Record<string, MemoryActivityState>;
  filesByRoot: Record<string, FilesRootState>;
  installedSkills: InstalledSkill[];
  skills: AvailableSkill[];
  skillsLoading: boolean;
  skillsError: string | null;
  skillCollection: CollectionSkill[];
  skillCollectionLoading: boolean;
  skillCollectionError: string | null;
  skillInstallProgress: {
    installId: string;
    sourceUrl: string;
    phase: "fetching" | "writing";
    completed: number;
    total: number;
    skillName?: string;
  } | null;
  conversations: ConversationSummary[];
  archivedByAgent: Record<string, ConversationSummary[]>;
  archivedLoading: boolean;
  archivedError: string | null;
  conversationsLoading: boolean;
  /** True from first paint until the FULL verified list lands. */
  conversationsRefreshing: boolean;
  conversationsLoaded: boolean;
  /** null is the new, unsent chat. */
  activeId: string | null;
  chats: Record<string, ChatState>;
  /** Unsent composer text per chat. */
  drafts: Record<string, string>;
  /** Working directory and model picked in the composer but not yet sent. */
  cwdOverrides: Record<string, string>;
  modelOverrides: Record<string, string>;
  /** Reasoning-effort pick per conversation (absent = model default). */
  effortOverrides: Record<string, "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max">;
  /** Images staged for the next send (cleared on send). */
  stagedAttachments: import("../electron/libs/attachments.js").AttachmentView[];
  /** Non-image file path references staged for the next send (cleared on send). */
  stagedFiles: import("../electron/libs/attachments.js").FileAttachment[];
  /** The first message of a new chat, shown while its conversation is created. */
  pendingFirstMessage: ChatTextRow | null;
  notice: string | null;
  settingsTab: SettingsTab;
  appearancePreferences: AppearancePreferences;
  newAgentOpen: boolean;

  checkAuthSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  logout: () => Promise<void>;
  bootstrap: () => Promise<void>;
  handleEvent: (event: AppEvent) => void;
  refreshAgents: () => Promise<void>;
  refreshModels: (force?: boolean) => Promise<void>;
  selectAgent: (agentId: string) => Promise<void>;
  createAgent: (input: { name: string; model?: string }) => Promise<void>;
  updateAgent: (update: AgentUpdate) => Promise<AgentSummary>;
  deleteAgent: () => Promise<void>;
  openChat: (conversationId: string | null) => void;
  loadHistory: (conversationId: string, limit?: number) => Promise<void>;
  refreshChatTail: (conversationId: string) => Promise<void>;
  send: (text: string) => Promise<void>;
  stop: () => void;
  respondApproval: (requestId: string, decision: ApprovalDecision) => void;
  renameConversation: (conversationId: string, title: string) => Promise<void>;
  archiveConversation: (conversationId: string) => Promise<void>;
  restoreConversation: (conversationId: string) => Promise<void>;
  saveSettings: (update: SettingsUpdate) => Promise<void>;
  loadProviders: () => Promise<void>;
  connectProvider: (input: {
    providerId: string;
    authMethodId?: string;
    fields: Record<string, string>;
  }) => Promise<void>;
  disconnectProvider: (input: { providerId: string; providerName?: string }) => Promise<void>;
  openMemory: () => void;
  openSchedules: () => void;
  refreshMonitorSchedules: () => Promise<void>;
  openArchived: () => void;
  openSkills: () => void;
  openFiles: () => void;
  openConnectors: () => void;
  refreshConnectors: () => Promise<void>;
  loadYourConnectors: () => Promise<void>;
  refreshComposioSessionState: () => Promise<void>;
  loadComposioToolkits: (options?: { search?: string; append?: boolean }) => Promise<void>;
  connectComposioToolkit: (toolkitSlug: string, toolkit?: Partial<ComposioToolkit>) => Promise<void>;
  cancelComposioConnect: () => void;
  toggleComposioToolkit: (toolkitSlug: string, enabled: boolean) => Promise<void>;
  setComposioMasterEnabled: (enabled: boolean) => Promise<void>;
  attachComposioToAgent: () => Promise<void>;
  addCustomMcpServer: (server: CustomMcpServerInput) => Promise<void>;
  loadFolder: (root: string, folderPath: string) => Promise<void>;
  loadMoreFolder: (root: string, folderPath: string) => Promise<void>;
  toggleFolder: (root: string, folderPath: string) => Promise<void>;
  selectFile: (root: string, filePath: string) => Promise<void>;
  refreshFiles: (root?: string) => Promise<void>;
  refreshArchived: () => Promise<void>;
  loadSkills: () => Promise<void>;
  deleteInstalledSkill: (skillPath: string) => Promise<void>;
  loadSkillCollection: (forceRefresh?: boolean) => Promise<void>;
  installSkillFromGitHub: (
    url: string,
    options?: { overwrite?: boolean; installId?: string },
  ) => Promise<SkillInstallResult>;
  cancelSkillInstall: (installId?: string) => void;
  syncSkills: () => Promise<void>;
  enableSkill: (skillPath: string) => Promise<string>;
  disableSkill: (name: string) => Promise<string>;
  loadMemory: () => Promise<void>;
  loadMemoryActivity: (force?: boolean) => Promise<void>;
  saveMemoryFile: (path: string, content: string) => Promise<void>;
  deleteMemoryFile: (path: string) => Promise<void>;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  loadGeneralPreferences: () => Promise<void>;
  updateGeneralPreferences: (update: GeneralSettingsUpdate) => Promise<void>;
  loadAppearancePreferences: () => Promise<void>;
  updateAppearancePreferences: (update: AppearanceSettingsUpdate) => Promise<void>;
  pickBackgroundImage: () => Promise<void>;
  removeBackgroundImage: () => Promise<void>;
  pickUserPicture: () => Promise<void>;
  removeUserPicture: () => Promise<void>;
  reconnect: () => void;
  pickCwd: () => Promise<void>;
  setCwd: (cwd: string) => void;
  setModel: (handle: string) => void;
  setEffort: (effort: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | null) => void;
  /** Stage image or file attachments for the active conversation's next send. */
  pickImages: () => Promise<void>;
  /** Stage clipboard-pasted images via the same intake pipeline. */
  pasteImages: (files: File[]) => Promise<void>;
  removeAttachment: (id: string) => void;
  removeFile: (id: string) => void;
  refreshComputers: () => Promise<void>;
  refreshExecutionMode: () => Promise<void>;
  /** Seed adoption state from the main process (events only fire on CHANGE —
   * adoption during connect() predates the renderer's subscription). */
  refreshRemoteAdoption: () => void;
  hydrateEnvOverrides: () => void;
  refreshRemoteHandover: () => void;
  refreshPinnedConversations: () => void;
  togglePinnedConversation: (conversationId: string) => void;
  refreshConversationIcons: () => void;
  setConversationIcon: (conversationId: string, icon: string | null) => void;
  markConversationRead: (conversationId: string, updatedAt: number) => void;
  advanceReadState: (conversationId: string, seenAt: number) => void;
  noteConversationAgent: (conversationId: string, agentId: string) => void;
  markAllRead: () => void;
  pickEnvironment: (selector: ComputerSelectorField | null | undefined) => void;
  /** Set the working folder for the ACTIVE conversation on the ACTIVE
   * environment target (remote/sandbox flows). */
  setEnvCwd: (folder: string) => void;
  setDraft: (text: string) => void;
  setNotice: (notice: string | null) => void;
  setNewAgentOpen: (open: boolean) => void;
  openAgentSettings: () => void;
  closeAgentSettings: () => void;
  loadAgentAvatar: (agentId: string, force?: boolean) => Promise<string | null>;
};

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function patchChat(
  state: AppState,
  conversationId: string,
  patch: (chat: ChatState) => Partial<ChatState>,
): Pick<AppState, "chats"> {
  const chat = state.chats[conversationId] ?? EMPTY_CHAT;
  return { chats: { ...state.chats, [conversationId]: { ...chat, ...patch(chat) } } };
}

function upsertConversation(
  list: ConversationSummary[],
  conversation: ConversationSummary,
): ConversationSummary[] {
  return [conversation, ...list.filter((item) => item.id !== conversation.id)].sort(
    (a, b) => b.updatedAt - a.updatedAt,
  );
}

const CLEARED = {
  agents: [],
  agentsLoaded: false,
  agentId: null,
  models: [],
  executionMode: "local",
  computers: [],
  computersLoading: false,
  computersError: null,
  envOverrides: {},
  envCwdOverrides: {},
  remoteHandover: { phase: "stable" },
  pinnedConversations: [],
  conversationIcons: {},
  readCursors: {},
  agentReadFloors: {},
  conversationAgentIndex: {},
  runningConversations: new Set<string>(),
  agentActivity: {},
  monitorSchedules: {},
  conversationUsage: {},
  conversationSystem: {},
  agentMcpServers: {},
  composioAccounts: {},
  composioExpiredAccounts: {},
  composioSessionState: {},
  composioEnabledToolkits: {},
  composioToggleBusy: {},
  connectorsLoading: false,
  connectorsError: null,
  composioToolkits: [],
  composioNextCursor: null,
  composioTotalItems: 0,
  composioSearch: "",
  composioToolkitsLoading: false,
  composioToolkitsError: null,
  composioConnectState: { status: "idle" },
  remoteAdoption: { kind: "none" },
  remoteAuth: { status: "idle" },
  providers: null,
  view: "chat",
  agentSettingsReturnView: "chat",
  settingsReturnView: "chat",
  agentAvatars: {},
  schedulesFromChat: false,
  memory: null,
  memoryActivityByAgent: {},
  filesByRoot: {},
  installedSkills: [],
  skills: [],
  skillsLoading: false,
  skillsError: null,
  skillCollection: [],
  skillCollectionLoading: false,
  skillCollectionError: null,
  skillInstallProgress: null,
  conversations: [],
  archivedByAgent: {},
  archivedLoading: false,
  archivedError: null,
  conversationsLoading: false,
  conversationsRefreshing: false,
  conversationsLoaded: false,
  activeId: null,
  chats: {},
  pendingFirstMessage: null,
} satisfies Partial<AppState>;

function initialAppearanceState(): AppearancePreferences {
  if (typeof window !== "undefined" && window.initialAppearance) {
    return window.initialAppearance;
  }
  const cached = readCachedAppearance();
  return cached ? { ...DEFAULT_APPEARANCE_PREFERENCES, ...cached } : DEFAULT_APPEARANCE_PREFERENCES;
}

export const useAppStore = create<AppState>((set, get) => ({
  authStatus: "checking",
  authEmail: null,
  authNetworkError: null,
  settings: null,
  connection: null,
  ...CLEARED,
  drafts: {},
  cwdOverrides: {},
  modelOverrides: {},
  effortOverrides: {},
  stagedAttachments: [],
  stagedFiles: [],
  notice: null,
  settingsTab: "general",
  generalPreferences: DEFAULT_GENERAL_PREFERENCES,
  appearancePreferences: initialAppearanceState(),
  newAgentOpen: false,

  checkAuthSession: async () => {
    set({ authStatus: "checking", authNetworkError: null });
    try {
      const result = await api.checkAuthSession();
      if (result.status === "authenticated") {
        set({
          authStatus: "authenticated",
          authEmail: result.email,
          authNetworkError: null,
        });
      } else if (result.status === "unauthenticated") {
        set({
          authStatus: "unauthenticated",
          authEmail: null,
          authNetworkError: null,
        });
      } else {
        set({
          authStatus: "network_error",
          authNetworkError: result.message,
        });
      }
    } catch {
      set({
        authStatus: "network_error",
        authNetworkError: "Could not verify your session. Check your connection and try again.",
      });
    }
  },

  login: async (email, password) => {
    try {
      const result = await api.authLogin({ email, password });
      if (result.ok) {
        set({
          authStatus: "authenticated",
          authEmail: result.email,
          authNetworkError: null,
          ...(result.persistenceWarning ? { notice: result.persistenceWarning } : {}),
        });
        return { ok: true };
      }
      return { ok: false, message: result.message };
    } catch {
      return { ok: false, message: "Could not sign in right now. Please try again." };
    }
  },

  logout: async () => {
    await api.authLogout().catch(() => undefined);
    set({
      ...CLEARED,
      settings: null,
      connection: null,
      drafts: {},
      cwdOverrides: {},
      modelOverrides: {},
      effortOverrides: {},
      stagedAttachments: [],
      stagedFiles: [],
      newAgentOpen: false,
      authStatus: "unauthenticated",
      authEmail: null,
      authNetworkError: null,
    });
  },

  bootstrap: async () => {
    const [settings, connection] = await Promise.all([api.getSettings(), api.getConnection()]);
    set({ settings });
    void get().loadGeneralPreferences();
    void get().loadAppearancePreferences();
    get().handleEvent({ type: "connection", state: connection });
    // Close the publish-before-subscribe window: the ready event can fire
    // BETWEEN the snapshot above and this line (subscription is attached
    // before bootstrap runs, but the snapshot itself is stale by one tick).
    // Re-fetch once; if the state moved, replay the fresh one.
    try {
      const latest = await api.getConnection();
      const seen = get().connection;
      if (latest.status !== seen?.status) {
        get().handleEvent({ type: "connection", state: latest });
      }
    } catch {
      /* the snapshot stands */
    }
  },

  handleEvent: (event) => {
    switch (event.type) {
      case "remote_handover":
        set({ remoteHandover: event.handover });
        if (event.handover.phase === "stable") void get().refreshComputers();
        return;
      case "remote_adoption":
        set({ remoteAdoption: event.adoption });
        // Every adoption rotation (adopt → owned → adopt-back) re-reads the
        // fleet list — the world changed.
        void get().refreshComputers();
        return;
      case "remote_auth":
        set({ remoteAuth: event.auth });
        return;
      case "connection": {
        const previous = get().connection;
        set({ connection: event.state });
        if (event.state.status === "ready" && previous?.status !== "ready") {
          void get().refreshAgents();
          // Conversation lists can go stale across connection cycles (mode
          // switches swap which registry serves the list). Reload alongside
          // agents on every ready transition.
          const agentId = get().agentId;
          if (agentId) {
            void api
              .listConversations(agentId)
              .then((conversations) => set({ conversations, conversationsLoaded: true }))
              .catch(() => undefined);
          }
          get().refreshRemoteAdoption();
          get().refreshRemoteHandover();
          // The fleet registry is account-level and survives connection
          // cycles — re-read it on every ready transition (handovers trigger
          // reconnects; without this the CLEARED wipe below left it empty).
          void get().refreshComputers();
          void get().refreshExecutionMode();
          void api
            .getAvailableSkills()
            .then((skills) => {
              if (skills.length > 0 && get().skills.length === 0) set({ skills });
            })
            .catch(() => undefined);
        } else if (event.state.status !== "ready" && previous?.status === "ready") {
          // Agents and conversations belong to the backend that just went
          // away. Computers do NOT — they're account registry data; keep the
          // last-good list across the flicker.
          const keptComputers = get().computers;
          const keptLoading = get().computersLoading;
          const keptError = get().computersError;
          set(CLEARED);
          set({
            computers: keptComputers,
            computersLoading: keptLoading,
            computersError: keptError,
          });
        }
        break;
      }
      case "turn.started":
        set((state) => ({
          ...patchChat(state, event.conversationId, () => ({
            running: true,
            error: null,
            activity: "Starting",
          })),
          runningConversations: new Set(state.runningConversations).add(event.conversationId),
          // Source-truth index seeding: the turn knows its agent.
          ...(event.agentId
            ? {
                conversationAgentIndex: {
                  ...state.conversationAgentIndex,
                  [event.conversationId]: event.agentId,
                },
              }
            : {}),
        }));
        break;
        break;
      case "turn.rows":
        set((state) =>
          patchChat(state, event.conversationId, (chat) => ({
            rows: upsertRows(chat.rows, event.rows),
          })),
        );
        break;
      case "turn.rows.removed": {
        const removed = new Set(event.keys);
        set((state) =>
          patchChat(state, event.conversationId, (chat) => ({
            rows: chat.rows.filter((row) => !removed.has(row.key)),
          })),
        );
        break;
      }
      case "turn.activity":
        set((state) =>
          patchChat(state, event.conversationId, () => ({ activity: event.activity })),
        );
        break;
      case "turn.finished":
        set((state) => {
          const next = new Set(state.runningConversations);
          next.delete(event.conversationId);
          return {
            ...patchChat(state, event.conversationId, () => ({
              running: false,
              activity: null,
              approvals: [],
              error: event.error ?? null,
            })),
            runningConversations: next,
            ...(event.usage
              ? {
                  conversationUsage: {
                    ...state.conversationUsage,
                    [event.conversationId]: {
                      contextTokens: event.usage.contextTokens,
                      promptTokens: event.usage.promptTokens ?? null,
                      completionTokens: event.usage.completionTokens ?? null,
                    },
                  },
                }
              : {}),
          };
        });
        // The agent may have rewritten its memory during the turn.
        if (get().view === "memory") {
          void get().loadMemory();
          void get().loadMemoryActivity(true);
        }
        if (get().view === "skills") void get().loadSkills();
        break;
      case "approval.requested":
        set((state) => ({
          ...patchChat(state, event.conversationId, (chat) => ({
            approvals: [
              ...chat.approvals.filter((item) => item.requestId !== event.request.requestId),
              event.request,
            ],
          })),
          // Waiting on a human decision IS unread-worthy. event.agentId is
          // the SOURCE truth (threaded at the turn); index is fallback for
          // older event shapes only.
          ...((event.agentId ?? state.conversationAgentIndex[event.conversationId])
            ? {
                agentActivity: {
                  ...state.agentActivity,
                  [event.agentId ?? state.conversationAgentIndex[event.conversationId]!]: Date.now(),
                },
              }
            : {}),
        }));
        break;
      case "approval.resolved":
        set((state) =>
          patchChat(state, event.conversationId, (chat) => ({
            approvals: chat.approvals.filter((item) => item.requestId !== event.requestId),
          })),
        );
        break;
      case "conversation.updated": {
        // ANY agent's activity bumps its freshness — the unselected-unread
        // dot derives from this live (the 30s poll only covers cron fires
        // that don't emit conversation.updated).
        if (event.conversation.agentId) {
          const at = event.conversation.updatedAt ?? Date.now();
          set((state) => ({
            agentActivity: {
              ...state.agentActivity,
              [event.conversation.agentId]: Math.max(at, state.agentActivity[event.conversation.agentId] ?? 0),
            },
          }));
        }
        // An update to the OPEN conversation is seen the moment it renders.
        if (event.conversation.agentId !== get().agentId) break;
        set((state) => ({
          conversations: upsertConversation(state.conversations, event.conversation),
        }));
        // AFTER the upsert: the open conversation is seen. Mark with the
        // event's own updatedAt (mapped by toConversationSummary semantics)
        // +1ms so the cursor always beats the row regardless of clock skew.
        if (get().activeId === event.conversation.id) {
          const row = get().conversations.find((c) => c.id === event.conversation.id);
          get().advanceReadState(event.conversation.id, (row?.updatedAt ?? Date.now()) + 1);
        }
        break;
      }
      case "conversation.system":
        set((state) => ({
          conversationSystem: {
            ...state.conversationSystem,
            [event.conversationId]: event.system,
          },
        }));
        break;
      case "skills.updated":
        set({ skills: event.skills });
        break;
      case "skills.install_progress":
        set((state) => {
          if (
            state.skillInstallProgress &&
            state.skillInstallProgress.installId !== event.installId
          ) {
            return state;
          }
          return {
            skillInstallProgress: {
              installId: event.installId,
              sourceUrl: state.skillInstallProgress?.sourceUrl ?? "",
              phase: event.phase,
              completed: event.completed,
              total: event.total,
              ...(event.skillName ? { skillName: event.skillName } : {}),
            },
          };
        });
        break;
      case "menu":
        if (event.command === "new-chat") get().openChat(null);
        else get().openSettings("general");
        break;
    }
  },

  refreshAgents: async () => {
    try {
      const [agents, settings] = await Promise.all([api.listAgents(), api.getSettings()]);
      set({ agents, agentsLoaded: true, settings });
      void get().refreshModels();
      void get().refreshExecutionMode();
      get().refreshPinnedConversations();
      get().refreshConversationIcons();
      get().hydrateEnvOverrides();
      void window.bridge.getReadCursors().then((cursors) => set({ readCursors: cursors }));
      get().refreshRemoteAdoption();
      get().refreshRemoteHandover();
      const connection = get().connection;
      if (connection?.status === "ready" && connection.providers) void get().loadProviders();

      const agentId =
        agents.find((agent) => agent.id === settings.agentId)?.id ?? agents[0]?.id ?? null;
      if (agentId) await get().selectAgent(agentId);
      else {
        set({
          agentId: null,
          conversations: [],
          conversationsLoading: false,
  conversationsRefreshing: false, conversationsLoaded: true,
          activeId: null,
          view: "chat",
          memory: null,
        });
      }
    } catch (error) {
      set({ agentsLoaded: true, notice: errorMessage(error) });
    }
  },

  /**
   * Re-reads the model list. Provider availability changes independently of the
   * connection — a BYOK server can start long after the app — so the picker
   * refreshes on open instead of relying on the one fetch at connect time.
   * `force` bypasses the backend's availability cache (a few seconds of
   * provider probes), needed when a provider just came back up. Keeps the
   * previous list on failure; the next open retries.
   */
  refreshModels: async (force = false) => {
    try {
      set({ models: await api.listModels(force) });
    } catch {
      // A stale list beats an empty one.
    }
  },

  selectAgent: async (agentId) => {
    // Idempotent: re-selecting the already-loaded agent must not wipe to a
    // loading state (stray re-clicks / restore races looked like the app
    // resetting on conversation click).
    if (get().agentId === agentId && get().conversationsLoaded) return;
    set({
      agentId,
      conversationsLoading: true,
      conversationsRefreshing: true,
      conversations: [],
      conversationsLoaded: false,
      activeId: null,
      pendingFirstMessage: null,
      view: "chat",
      agentSettingsReturnView: "chat",
      memory: null,
      filesByRoot: {},
    });
    void api
      .updateSettings({ agentId })
      .then((settings) => set({ settings }))
      .catch(() => undefined);
    try {
      // Restore the agent's last-open conversation (not a forced new chat).
      try {
        const settings = await api.getSettings();
        const stored = settings.lastConversationByAgent?.[agentId];
        if (stored && get().agentId === agentId) {
          set({ activeId: stored });
          // Restoring opens it — mark seen at restore time (Uncia conditional:
          // the restored conversation must not read as unread on arrival).
          get().advanceReadState(stored, Date.now());
          // Restoring must also DRIVE the load — openChat's loadHistory
          // doesn't run for a restored id (the transcript spun until a
          // manual click).
          const chat = get().chats[stored];
          if (!chat?.loaded && !chat?.loading) void get().loadHistory(stored);
        }
      } catch {
        /* absent setting — stay on new chat */
      }
      // Progressive: first 25 paint immediately (cheap filter, no probes);
      // the full verified list replaces it when ready.
      // Monitor badges: schedules attached to each conversation (cron's
      // conversation_id grouping).
      void window.bridge
        .schedulesByConversation({ agentId })
        .then((monitorSchedules) => {
          if (get().agentId === agentId) set({ monitorSchedules });
        })
        .catch(() => undefined);
      const first = await api.listConversationsFirstPage(agentId);
      if (get().agentId === agentId && get().conversations.length === 0) {
        // First paint IS a loaded state — clear the loading flag here; the
        // full verified list silently replaces the content later.
        set({ conversations: first, conversationsLoading: false, conversationsLoaded: true });
      }
      const conversations = await api.listConversations(agentId);
      // Index conversation->agent for cross-agent turn-event resolution.
      set((state) => {
        const idx = { ...state.conversationAgentIndex };
        for (const c of conversations) idx[c.id] = agentId;
        return { conversationAgentIndex: idx };
      });
      if (get().agentId === agentId) {
        const cursors = get().readCursors;
        const anyUnread = conversations.some(
          (c) => (cursors[c.id] ?? 0) < c.updatedAt,
        );
        if (!anyUnread) {
          set((state) => ({
            conversations,
            conversationsLoading: false,
  conversationsRefreshing: false,
            conversationsLoaded: true,
            agentReadFloors: {
              ...state.agentReadFloors,
              [agentId]: Date.now(),
            },
          }));
        } else {
          set({ conversations, conversationsLoading: false, conversationsLoaded: true, conversationsRefreshing: false });
        }
      }
    } catch (error) {
      if (get().agentId === agentId) {
        set({ conversationsLoading: false, conversationsRefreshing: false, conversationsLoaded: true, notice: errorMessage(error) });
      }
    }
  },

  createAgent: async (input) => {
    const agent = await api.createAgent(input);
    set((state) => ({ agents: [agent, ...state.agents.filter((item) => item.id !== agent.id)] }));
    await get().selectAgent(agent.id);
  },

  // Update and delete reject on failure so the dialog can show the reason.
  updateAgent: async (update) => {
    const { agentId } = get();
    if (!agentId) throw new Error("No agent is selected.");
    const agent = await api.updateAgent(agentId, update);
    set((state) => ({
      agents: state.agents.map((item) => (item.id === agent.id ? agent : item)),
    }));
    return agent;
  },

  deleteAgent: async () => {
    const { agentId } = get();
    if (!agentId)         return;
    await api.deleteAgent(agentId);
    set({ view: "chat", agentSettingsReturnView: "chat" });
    // Picks another agent, or shows the "create your first agent" screen.
    await get().refreshAgents();
  },

  openChat: (conversationId) => {
    // Persist the agent's last-open conversation for switch-restore.
    const currentAgent = get().agentId;
    if (currentAgent && conversationId) {
      void api
        .updateSettings({
          lastConversationByAgent: { [currentAgent]: conversationId },
        } as never)
        .catch(() => undefined);
    }
    // Opening marks the conversation seen. Date.now() (not the list's
    // possibly-stale updatedAt) so the cursor covers any message that
    // arrived between the list load and this open — the amber unread dot
    // must clear on open, not linger until the next poll.
    if (conversationId) {
      get().markConversationRead(conversationId, Date.now());
    }
    set({ activeId: conversationId, view: "chat" });
    if (!conversationId) return;
    const chat = get().chats[conversationId];
    if (!chat?.loaded && !chat?.loading) void get().loadHistory(conversationId);
  },

  loadHistory: async (conversationId, limit) => {
    const pageSize = limit ?? get().chats[conversationId]?.limit ?? HISTORY_PAGE;
    historyGeneration.set(conversationId, (historyGeneration.get(conversationId) ?? 0) + 1);
    set((state) => patchChat(state, conversationId, () => ({ loading: true, limit: pageSize })));
    try {
      const history = await api.loadHistory(conversationId, pageSize);
      set((state) =>
        patchChat(state, conversationId, (chat) => ({
          rows: mergeHistory(history.rows, chat.rows),
          loaded: true,
          loading: false,
          hasMore: history.hasMore,
          running: history.running,
          activity: history.running ? (chat.activity ?? history.activity) : null,
          approvals: history.approvals,
        })),
      );
    } catch (error) {
      set((state) =>
        patchChat(state, conversationId, () => ({
          loaded: true,
          loading: false,
          error: errorMessage(error),
        })),
      );
    }
  },

  /**
   * Pull the tail of a conversation and merge it in, without disturbing the
   * page size, the "load earlier" cursor or the loading flag. Used to pick up
   * messages written by another client — the CLI, another machine — since the
   * app only streams turns it started itself.
   */
  refreshChatTail: async (conversationId) => {
    const chat = get().chats[conversationId];
    if (chat?.loading) return;
    // A chat that never finished its first load must go through the full path,
    // otherwise the tail merge has nothing to merge into.
    if (!chat?.loaded) {
      await get().loadHistory(conversationId);
      return;
    }
    const generation = historyGeneration.get(conversationId) ?? 0;
    try {
      let history = await api.loadHistory(conversationId, TAIL_PAGE);
      lastTailRefreshError.delete(conversationId);
      if ((historyGeneration.get(conversationId) ?? 0) !== generation) return;

      // When another client wrote a long turn (more than TAIL_PAGE raw messages),
      // the 30-message tail does not overlap screen rows. Widen the fetch until it
      // bridges back to existing rows so user messages in the gap are never skipped.
      const MAX_TAIL_BRIDGE_LIMIT = 500;
      let widenedLimit = 0;
      const overlapsScreen = (tailRows: readonly ChatRow[]): boolean => {
        const screenRows = get().chats[conversationId]?.rows ?? [];
        if (screenRows.length === 0 || tailRows.length === 0) return true;
        const tailIds = new Set(tailRows.map(rowIdentity));
        return screenRows.some((row) => tailIds.has(rowIdentity(row)));
      };
      let nextLimit = Math.max(chat.limit, HISTORY_PAGE);
      while (history.hasMore && !overlapsScreen(history.rows) && nextLimit <= MAX_TAIL_BRIDGE_LIMIT) {
        if ((historyGeneration.get(conversationId) ?? 0) !== generation) return;
        widenedLimit = nextLimit;
        history = await api.loadHistory(conversationId, nextLimit);
        if (nextLimit >= MAX_TAIL_BRIDGE_LIMIT) break;
        nextLimit = Math.min(nextLimit + HISTORY_PAGE, MAX_TAIL_BRIDGE_LIMIT);
      }
      if ((historyGeneration.get(conversationId) ?? 0) !== generation) return;

      set((state) =>
        patchChat(state, conversationId, (current) => {
          if (current.loading) return current;
          return {
            rows: mergeTail(current.rows, history.rows),
            limit: Math.max(current.limit, widenedLimit),
            running: history.running,
            activity: history.running ? (current.activity ?? history.activity) : null,
            approvals: history.approvals,
          };
        }),
      );
    } catch (error) {
      const message = errorMessage(error);
      if (lastTailRefreshError.get(conversationId) !== message) {
        lastTailRefreshError.set(conversationId, message);
        console.warn(`[refreshChatTail] failed for ${conversationId}:`, message);
      }
    }

    // Periodically re-read the active agent so external model/context-window
    // changes reach the composer gauge without requiring an app restart.
    const activeAgentId = get().agentId;
    if (activeAgentId) {
      const now = Date.now();
      if (now - (lastAgentRefreshAt.get(activeAgentId) ?? 0) >= AGENT_REFRESH_MS) {
        lastAgentRefreshAt.set(activeAgentId, now);
        void api
          .getAgent(activeAgentId)
          ?.then((details) => {
            if (!details || typeof details.id !== "string") return;
            set((state) => ({
              agents: state.agents.map((item) =>
                item.id === details.id
                  ? {
                      ...item,
                      name: details.name,
                      description: details.description,
                      model: details.model,
                      contextWindow: details.contextWindow,
                    }
                  : item,
              ),
            }));
          })
          .catch(() => undefined);
      }
    }
  },

  send: async (rawText) => {
    const rawTrimmed = rawText.trim();
    const state = get();
    const { agentId, activeId, stagedAttachments, stagedFiles } = state;
    if ((!rawTrimmed && stagedAttachments.length === 0 && stagedFiles.length === 0) || !agentId) return;
    const fileRefs = stagedFiles.map((f) => `[Attached file: ${f.path}]`).join("\n");
    const text = fileRefs
      ? rawTrimmed
        ? `${rawTrimmed}\n\n${fileRefs}`
        : fileRefs
      : rawTrimmed || "See attached image.";
    const key = activeId ?? NEW_CHAT;
    // Mid-run sends QUEUE server-side for existing conversations (runtime
    // multiplexes the active session); only the first message is single-flight.
    if (activeId ? false : state.pendingFirstMessage) return;
    if (activeId && !state.chats[activeId]?.running) {
      // fall through — normal send path
    }

    const otid = crypto.randomUUID();
    const userRow = optimisticUserRow(text, otid, stagedAttachments);
    const cwd = selectCwd(state, key);
    const pickedModel = state.modelOverrides[key];
    const currentModel = state.conversations.find((item) => item.id === activeId)?.model;
    const model = pickedModel && pickedModel !== currentModel ? pickedModel : undefined;

    const clearComposer = (id: string) => (current: AppState) => {
      const drafts = { ...current.drafts };
      const cwdOverrides = { ...current.cwdOverrides };
      const modelOverrides = { ...current.modelOverrides };
      delete drafts[id];
      delete cwdOverrides[id];
      delete modelOverrides[id];
      return { drafts, cwdOverrides, modelOverrides, stagedAttachments: [], stagedFiles: [] };
    };

    const wasRunning = activeId ? Boolean(state.chats[activeId]?.running) : false;
    if (activeId) {
      set((current) => ({
        ...clearComposer(activeId)(current),
        ...patchChat(current, activeId, (chat) => ({
          rows: upsertRows(chat.rows, [userRow]),
          running: true,
          error: null,
          activity: "Starting",
        })),
        // Mid-run sends queue: model/effort/folder picks apply to the
        // NEXT new run (they bind at session creation), not this one.
        ...(wasRunning
          ? { notice: "Queued — model/effort/folder picks apply to the next new run." }
          : {}),
      }));
    } else {
      set((current) => ({ ...clearComposer(NEW_CHAT)(current), pendingFirstMessage: userRow }));
    }

    try {
      const pickedEnv =
      key in state.envOverrides ? state.envOverrides[key] : undefined;
    let pickedEffort = key in state.effortOverrides ? state.effortOverrides[key] : undefined;
    // The SDK rejects "max" (validator Set, 0.8.32–0.8.90) AND "xhigh" has no
    // glm catalog row (tier resolution fails server-side). Only tiers present
    // in BOTH the catalog capabilities and the SDK Set are sendable; the menu
    // filters to those. "Auto" (no effort pick) sends the model's default
    // (glm: the max row) through the no-reasoningEffort path — the honest way
    // to run glm at full reasoning today.
    if (pickedEffort === "max") pickedEffort = undefined;
      const conversation = await api.sendMessage({
        agentId,
        conversationId: activeId,
        text,
        otid,
        cwd,
        ...(model ? { model } : {}),
        ...(stagedAttachments.length > 0 ? { attachments: stagedAttachments } : {}),
        // Explicit environment pick: null = cloud sandbox, object = a
        // registered computer, undefined = the mode's default (omitted).
        ...(pickedEnv !== undefined ? { computer: pickedEnv ?? undefined } : {}),
        ...(pickedEffort !== undefined ? { reasoningEffort: pickedEffort } : {}),
      });
      set((current) => ({
        conversations: upsertConversation(current.conversations, {
          ...conversation,
          model: model ?? conversation.model,
        }),
        ...(activeId
          ? {}
          : {
              // The turn may already be streaming into this conversation; the
              // first message always leads it.
              ...patchChat(current, conversation.id, (chat) => ({
                rows: upsertRows([userRow], chat.rows),
                loaded: true,
              })),
              pendingFirstMessage: null,
              activeId:
                current.pendingFirstMessage === userRow && current.activeId === null
                  ? conversation.id
                  : current.activeId,
            }),
      }));
    } catch (error) {
      // Nothing was sent: put the message back in the composer.
      set((current) => ({
        drafts: { ...current.drafts, [key]: current.drafts[key] || rawTrimmed },
        ...(stagedAttachments.length > 0 && current.stagedAttachments.length === 0
          ? { stagedAttachments }
          : {}),
        ...(stagedFiles.length > 0 && current.stagedFiles.length === 0
          ? { stagedFiles }
          : {}),
        notice: errorMessage(error),
        ...(activeId
          ? patchChat(current, activeId, (chat) => ({
              rows: chat.rows.filter((row) => rowIdentity(row) !== rowIdentity(userRow)),
              running: false,
              activity: null,
            }))
          : { pendingFirstMessage: null }),
      }));
    }
  },

  stop: () => {
    const { activeId } = get();
    if (activeId) void api.stopTurn(activeId);
  },

  respondApproval: (requestId, decision) => {
    const { activeId } = get();
    if (!activeId) return;
    set((state) =>
      patchChat(state, activeId, (chat) => ({
        approvals: chat.approvals.filter((item) => item.requestId !== requestId),
      })),
    );
    void api.respondApproval(activeId, requestId, decision);
  },

  renameConversation: async (conversationId, title) => {
    try {
      const conversation = await api.renameConversation(conversationId, title);
      set((state) => ({
        conversations: state.conversations.map((item) =>
          item.id === conversationId ? { ...item, title: conversation.title } : item,
        ),
      }));
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  archiveConversation: async (conversationId) => {
    try {
      await api.archiveConversation(conversationId);
      set((state) => {
        const chats = { ...state.chats };
        delete chats[conversationId];
        return {
          chats,
          conversations: state.conversations.filter((item) => item.id !== conversationId),
          activeId: state.activeId === conversationId ? null : state.activeId,
        };
      });
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  saveSettings: async (update) => {
    set({ settings: await api.updateSettings(update) });
    // Mode may have been applied by the dialog alongside these settings.
    void get().refreshExecutionMode();
  },

  loadProviders: async () => {
    try {
      set({ providers: await api.listProviders() });
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  // Connect and disconnect reject on failure so the form can show the reason.
  connectProvider: async (input) => {
    set({ providers: await api.connectProvider(input) });
    set({ models: await api.listModels(true) });
  },

  disconnectProvider: async (input) => {
    set({ providers: await api.disconnectProvider(input) });
    set({ models: await api.listModels(true) });
  },

  openMemory: () => {
    set({ view: "memory" });
    if (!get().memory) void get().loadMemory();
    const agentId = get().agentId;
    if (agentId && !get().memoryActivityByAgent[agentId]?.loaded) {
      void get().loadMemoryActivity();
    }
  },

  openSchedules: () => {
    set((state) => ({
      view: "schedules",
      schedulesFromChat: state.view === "chat" && state.activeId !== null,
    }));
  },

  refreshMonitorSchedules: async () => {
    const agentId = get().agentId;
    if (!agentId) return;
    try {
      const monitorSchedules = await api.schedulesByConversation({ agentId });
      if (get().agentId === agentId) set({ monitorSchedules });
    } catch {
      // Ignore transient failures when refreshing sidebar schedule badges.
    }
  },

  openArchived: () => {
    set({ view: "archived" });
    void get().refreshArchived();
  },

  openSkills: () => {
    set({ view: "skills" });
    void get().loadSkills();
  },

  openFiles: () => {
    set({ view: "files" });
    const state = get();
    const root = selectCwd(state, state.activeId ?? NEW_CHAT);
    if (root && !state.filesByRoot[root]?.children[root]) {
      void get().loadFolder(root, root);
    }
  },

  openConnectors: () => {
    set({ view: "connectors" });
    void get().refreshConnectors();
    if (get().settings?.hasComposioApiKey && get().composioToolkits.length === 0) {
      void get().loadComposioToolkits();
    }
  },

  refreshConnectors: async () => {
    const conversationId = get().activeId;
    if (conversationId) {
      try {
        const snapshot = await api.getConversationSystem(conversationId);
        if (snapshot) {
          set((state) => ({
            conversationSystem: {
              ...state.conversationSystem,
              [conversationId]: snapshot,
            },
          }));
        }
      } catch {
        // Keep the last snapshot already in state if main has none or is unavailable.
      }
    }
    await get().loadYourConnectors();
  },

  loadYourConnectors: async () => {
    const agentId = get().agentId;
    if (!agentId) return;
    set({ connectorsLoading: true, connectorsError: null });
    try {
      const hasKey = Boolean(get().settings?.hasComposioApiKey);
      const [servers, summary, sessionState] = await Promise.all([
        api.listAgentMcpServers(agentId).catch((err: unknown) => {
          throw err;
        }),
        hasKey
          ? api.listComposioConnectedAccounts(agentId)
          : Promise.resolve({ active: [], expired: [] }),
        hasKey
          ? api.getComposioSessionState(agentId)
          : Promise.resolve({ status: "none" } as ComposioSessionState),
      ]);
      set((state) => ({
        agentMcpServers: { ...state.agentMcpServers, [agentId]: servers },
        composioAccounts: { ...state.composioAccounts, [agentId]: summary.active },
        composioExpiredAccounts: { ...state.composioExpiredAccounts, [agentId]: summary.expired },
        composioSessionState: { ...state.composioSessionState, [agentId]: sessionState },
        ...(sessionState.status === "ok" && sessionState.enabledToolkits !== null
          ? {
              composioEnabledToolkits: {
                ...state.composioEnabledToolkits,
                [agentId]: sessionState.enabledToolkits,
              },
            }
          : {}),
        connectorsLoading: false,
      }));
    } catch (error) {
      set({ connectorsLoading: false, connectorsError: errorMessage(error) });
    }
  },

  refreshComposioSessionState: async () => {
    const agentId = get().agentId;
    if (!agentId || !get().settings?.hasComposioApiKey) return;
    const sessionState = await api.getComposioSessionState(agentId);
    set((state) => ({
      composioSessionState: { ...state.composioSessionState, [agentId]: sessionState },
      ...(sessionState.status === "ok" && sessionState.enabledToolkits !== null
        ? {
            composioEnabledToolkits: {
              ...state.composioEnabledToolkits,
              [agentId]: sessionState.enabledToolkits,
            },
          }
        : {}),
    }));
  },

  toggleComposioToolkit: async (toolkitSlug, enabled) => {
    const agentId = get().agentId;
    if (!agentId) return;
    const busyKey = `${agentId}:${toolkitSlug}`;
    set((state) => ({
      connectorsError: null,
      composioToggleBusy: { ...state.composioToggleBusy, [busyKey]: true },
    }));
    try {
      const result = await api.toggleComposioToolkit({ agentId, toolkitSlug, enabled });
      const servers = await api.listAgentMcpServers(agentId).catch(() => get().agentMcpServers[agentId] ?? []);
      set((state) => ({
        agentMcpServers: { ...state.agentMcpServers, [agentId]: servers },
        composioEnabledToolkits: {
          ...state.composioEnabledToolkits,
          [agentId]: result.enabledToolkits,
        },
        composioSessionState: {
          ...state.composioSessionState,
          [agentId]: {
            status: "ok",
            sessionId: result.sessionId,
            enabledToolkits: result.enabledToolkits,
          },
        },
        composioToggleBusy: { ...state.composioToggleBusy, [busyKey]: false },
      }));
    } catch (error) {
      set((state) => ({
        connectorsError: errorMessage(error),
        composioToggleBusy: { ...state.composioToggleBusy, [busyKey]: false },
      }));
    }
  },

  setComposioMasterEnabled: async (enabled) => {
    const agentId = get().agentId;
    if (!agentId) return;
    const busyKey = `${agentId}:__master__`;
    set((state) => ({
      connectorsError: null,
      composioToggleBusy: { ...state.composioToggleBusy, [busyKey]: true },
    }));
    try {
      await api.setComposioMasterEnabled({ agentId, enabled });
      await get().loadYourConnectors();
    } catch (error) {
      set({ connectorsError: errorMessage(error) });
    } finally {
      set((state) => ({
        composioToggleBusy: { ...state.composioToggleBusy, [busyKey]: false },
      }));
    }
  },

  loadComposioToolkits: async (options = {}) => {
    if (!get().settings?.hasComposioApiKey) return;
    const append = options.append === true;
    const search = options.search !== undefined ? options.search : get().composioSearch;
    const cursor = append ? get().composioNextCursor : null;
    if (append && !cursor) return;

    set({ composioToolkitsLoading: true, composioToolkitsError: null, composioSearch: search });
    try {
      const page = await api.listComposioToolkits({ search, limit: 24, cursor });
      set((state) => ({
        composioToolkits: append
          ? [...state.composioToolkits, ...page.items]
          : page.items,
        composioNextCursor: page.next_cursor,
        composioTotalItems: page.total_items,
        composioToolkitsLoading: false,
      }));
    } catch (error) {
      set({
        composioToolkitsLoading: false,
        composioToolkitsError: errorMessage(error),
      });
    }
  },

  connectComposioToolkit: async (toolkitSlug, toolkit) => {
    const agentId = get().agentId;
    if (!agentId) return;
    set({
      composioConnectState: {
        status: "waiting",
        toolkitSlug,
        toolkitName: toolkit?.name,
      },
    });
    try {
      const result = await api.connectComposioToolkit({ agentId, toolkitSlug, toolkit });
      set({
        composioConnectState: {
          status: "done",
          toolkitSlug,
          restartRequired: result.restartRequired,
        },
      });
      await get().loadYourConnectors();
    } catch (error) {
      set({
        composioConnectState: { status: "error", error: errorMessage(error) },
      });
    }
  },

  cancelComposioConnect: () => {
    const agentId = get().agentId;
    if (agentId) void api.cancelComposioConnect(agentId).catch(() => undefined);
    set({ composioConnectState: { status: "idle" } });
  },

  attachComposioToAgent: async () => {
    const agentId = get().agentId;
    if (!agentId) return;
    set({ connectorsError: null });
    try {
      await api.attachComposioToAgent(agentId);
      set({
        composioConnectState: {
          status: "done",
          toolkitSlug: "composio",
          restartRequired: true,
        },
      });
      await get().loadYourConnectors();
    } catch (error) {
      set({ connectorsError: errorMessage(error) });
    }
  },

  addCustomMcpServer: async (server) => {
    const agentId = get().agentId;
    if (!agentId) return;
    await api.addCustomMcpServer({ agentId, server });
    set({
      composioConnectState: {
        status: "done",
        toolkitSlug: server.name,
        restartRequired: true,
      },
    });
    await get().loadYourConnectors();
  },

  loadFolder: async (root, folderPath) => {
    const existing = get().filesByRoot[root]?.children[folderPath];
    if (existing?.loading) return;
    set((state) => {
      const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
      return {
        filesByRoot: {
          ...state.filesByRoot,
          [root]: {
            ...prevRoot,
            children: {
              ...prevRoot.children,
              [folderPath]: {
                folders: [],
                files: [],
                hasMore: false,
                loading: true,
                loadingMore: false,
                error: null,
              },
            },
          },
        },
      };
    });
    try {
      const listing = await api.listDirectory(folderPath, { includeFiles: true, limit: 200, offset: 0 });
      set((state) => {
        const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
        return {
          filesByRoot: {
            ...state.filesByRoot,
            [root]: {
              ...prevRoot,
              children: {
                ...prevRoot.children,
                [folderPath]: {
                  folders: listing.folders,
                  files: listing.files ?? [],
                  hasMore: listing.hasMore,
                  total: listing.total,
                  loading: false,
                  loadingMore: false,
                  error: null,
                },
              },
            },
          },
        };
      });
    } catch (error) {
      set((state) => {
        const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
        return {
          filesByRoot: {
            ...state.filesByRoot,
            [root]: {
              ...prevRoot,
              children: {
                ...prevRoot.children,
                [folderPath]: {
                  folders: [],
                  files: [],
                  hasMore: false,
                  loading: false,
                  loadingMore: false,
                  error: errorMessage(error),
                },
              },
            },
          },
        };
      });
    }
  },

  loadMoreFolder: async (root, folderPath) => {
    const currentEntry = get().filesByRoot[root]?.children[folderPath];
    if (!currentEntry || !currentEntry.hasMore || currentEntry.loading || currentEntry.loadingMore) return;
    const offset = currentEntry.folders.length + currentEntry.files.length;
    set((state) => {
      const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
      const entry = prevRoot.children[folderPath];
      if (!entry) return state;
      return {
        filesByRoot: {
          ...state.filesByRoot,
          [root]: {
            ...prevRoot,
            children: {
              ...prevRoot.children,
              [folderPath]: { ...entry, loadingMore: true, error: null },
            },
          },
        },
      };
    });
    try {
      const listing = await api.listDirectory(folderPath, {
        includeFiles: true,
        limit: 200,
        offset,
      });
      set((state) => {
        const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
        const entry = prevRoot.children[folderPath];
        if (!entry) return state;
        const folders = [...entry.folders];
        for (const folder of listing.folders) {
          if (!folders.includes(folder)) folders.push(folder);
        }
        const files = [...entry.files];
        for (const file of listing.files ?? []) {
          if (!files.includes(file)) files.push(file);
        }
        return {
          filesByRoot: {
            ...state.filesByRoot,
            [root]: {
              ...prevRoot,
              children: {
                ...prevRoot.children,
                [folderPath]: {
                  folders,
                  files,
                  hasMore: listing.hasMore,
                  total: listing.total,
                  loading: false,
                  loadingMore: false,
                  error: null,
                },
              },
            },
          },
        };
      });
    } catch (error) {
      set((state) => {
        const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
        const entry = prevRoot.children[folderPath];
        if (!entry) return state;
        return {
          filesByRoot: {
            ...state.filesByRoot,
            [root]: {
              ...prevRoot,
              children: {
                ...prevRoot.children,
                [folderPath]: {
                  ...entry,
                  loadingMore: false,
                  error: errorMessage(error),
                },
              },
            },
          },
        };
      });
    }
  },

  toggleFolder: async (root, folderPath) => {
    const currentRoot = get().filesByRoot[root] ?? EMPTY_FILES_ROOT;
    const nextExpanded = !currentRoot.expanded[folderPath];
    set((state) => {
      const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
      return {
        filesByRoot: {
          ...state.filesByRoot,
          [root]: {
            ...prevRoot,
            expanded: { ...prevRoot.expanded, [folderPath]: nextExpanded },
          },
        },
      };
    });
    const cached = get().filesByRoot[root]?.children[folderPath];
    if (nextExpanded && (!cached || cached.error)) {
      await get().loadFolder(root, folderPath);
    }
  },

  selectFile: async (root, filePath) => {
    const mode = classifyFilePath(filePath);
    if (mode === "binary") {
      set((state) => {
        const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
        return {
          filesByRoot: {
            ...state.filesByRoot,
            [root]: {
              ...prevRoot,
              selectedFile: filePath,
              fileKind: "binary",
              fileContent: null,
              fileLoading: false,
              fileError: null,
            },
          },
        };
      });
      return;
    }

    set((state) => {
      const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
      return {
        filesByRoot: {
          ...state.filesByRoot,
          [root]: {
            ...prevRoot,
            selectedFile: filePath,
            fileKind: mode,
            fileContent: null,
            fileLoading: true,
            fileError: null,
          },
        },
      };
    });

    try {
      if (mode === "image") {
        const base64 = await api.readBinaryFile(filePath);
        if (get().filesByRoot[root]?.selectedFile !== filePath) return;
        const mime = imageMimeType(filePath) ?? "image/png";
        set((state) => {
          const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
          return {
            filesByRoot: {
              ...state.filesByRoot,
              [root]: {
                ...prevRoot,
                fileKind: "image",
                fileContent: `data:${mime};base64,${base64}`,
                fileLoading: false,
                fileError: null,
              },
            },
          };
        });
      } else {
        const text = await api.readTextFile(filePath);
        if (get().filesByRoot[root]?.selectedFile !== filePath) return;
        if (text.includes("\0")) {
          set((state) => {
            const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
            return {
              filesByRoot: {
                ...state.filesByRoot,
                [root]: {
                  ...prevRoot,
                  fileKind: "binary",
                  fileContent: null,
                  fileLoading: false,
                  fileError: null,
                },
              },
            };
          });
          return;
        }
        set((state) => {
          const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
          return {
            filesByRoot: {
              ...state.filesByRoot,
              [root]: {
                ...prevRoot,
                fileKind: "text",
                fileContent: text,
                fileLoading: false,
                fileError: null,
              },
            },
          };
        });
      }
    } catch (error) {
      if (get().filesByRoot[root]?.selectedFile !== filePath) return;
      const message = errorMessage(error);
      const isBinaryFallback = mode === "text" && isUtf8DecodeError(message);
      set((state) => {
        const prevRoot = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
        return {
          filesByRoot: {
            ...state.filesByRoot,
            [root]: {
              ...prevRoot,
              fileKind: isBinaryFallback ? "binary" : prevRoot.fileKind,
              fileContent: null,
              fileLoading: false,
              fileError: isBinaryFallback ? null : message,
            },
          },
        };
      });
    }
  },

  refreshFiles: async (rootArg) => {
    const state = get();
    const root = rootArg ?? selectCwd(state, state.activeId ?? NEW_CHAT);
    if (!root) return;
    const prev = state.filesByRoot[root] ?? EMPTY_FILES_ROOT;
    const expandedFolders = Object.entries(prev.expanded)
      .filter(([, isOpen]) => isOpen)
      .map(([path]) => path);
    const selectedFile = prev.selectedFile;

    set((current) => {
      const currRoot = current.filesByRoot[root] ?? EMPTY_FILES_ROOT;
      return {
        filesByRoot: {
          ...current.filesByRoot,
          [root]: {
            ...currRoot,
            children: {},
          },
        },
      };
    });

    const toLoad = [root, ...expandedFolders.filter((path) => path !== root)];
    await Promise.all([
      ...toLoad.map((folderPath) => get().loadFolder(root, folderPath)),
      ...(selectedFile ? [get().selectFile(root, selectedFile)] : []),
    ]);
  },

  loadSkills: async () => {
    const { agentId, activeId } = get();
    if (!agentId) return;
    if (selectIsCloudOnly(get())) {
      set({
        installedSkills: [],
        skills: [],
        skillsLoading: false,
        skillsError: cloudOnlyMessage("Skills"),
      });
      return;
    }
    set({ skillsLoading: true, skillsError: null });
    // Secondary source: never block MemFS installed skills on device_status.
    void api
      .syncDeviceStatus({ agentId, conversationId: activeId ?? "default" })
      .then((skills) => {
        if (get().agentId === agentId && skills.length > 0) set({ skills });
      })
      .catch(() => undefined);
    try {
      const installedSkills = await api.listSkills(agentId);
      if (get().agentId === agentId) {
        set({ installedSkills, skillsLoading: false, skillsError: null });
      }
    } catch (error) {
      if (get().agentId === agentId) {
        set({
          skillsLoading: false,
          skillsError: selectIsCloudOnly(get()) ? cloudOnlyMessage("Skills") : errorMessage(error),
        });
      }
    }
  },

  deleteInstalledSkill: async (skillPath) => {
    const { agentId } = get();
    if (!agentId) return;
    set({ skillsError: null });
    try {
      await api.deleteSkill(agentId, skillPath);
      await get().loadSkills();
    } catch (error) {
      set({ skillsError: errorMessage(error) });
      throw error;
    }
  },

  loadSkillCollection: async (forceRefresh = false) => {
    set({ skillCollectionLoading: true, skillCollectionError: null });
    try {
      const result = await api.listSkillCollection(forceRefresh);
      set({
        skillCollection: result.items,
        skillCollectionLoading: false,
        skillCollectionError: result.error,
      });
    } catch (error) {
      set({
        skillCollectionLoading: false,
        skillCollectionError: errorMessage(error),
      });
    }
  },

  installSkillFromGitHub: async (url, options = {}) => {
    const { agentId } = get();
    if (!agentId) throw new Error("No agent is selected.");
    const installId = options.installId ?? crypto.randomUUID();
    set({
      skillsError: null,
      skillInstallProgress: {
        installId,
        sourceUrl: url,
        phase: "fetching",
        completed: 0,
        total: 0,
      },
    });
    try {
      const result = await api.installSkillFromGitHub({
        agentId,
        url,
        installId,
        overwrite: options.overwrite,
      });
      if (result.status === "installed") {
        await get().loadSkills();
      }
      return result;
    } finally {
      set((state) =>
        state.skillInstallProgress?.installId === installId
          ? { skillInstallProgress: null }
          : state,
      );
    }
  },

  cancelSkillInstall: (installId) => {
    const id = installId ?? get().skillInstallProgress?.installId;
    if (id) void api.cancelSkillInstall(id);
  },

  syncSkills: async () => {
    const { agentId, activeId } = get();
    set({ skillsLoading: true, skillsError: null });
    try {
      const skills = await api.syncDeviceStatus({
        agentId,
        conversationId: activeId ?? "default",
      });
      set({ skills, skillsLoading: false, skillsError: null });
    } catch (error) {
      set({ skillsLoading: false, skillsError: errorMessage(error) });
    }
  },

  enableSkill: async (skillPath) => {
    set({ skillsError: null });
    try {
      const skillName = await api.skillEnable(skillPath);
      await get().syncSkills();
      return skillName;
    } catch (error) {
      const message = errorMessage(error);
      set({ skillsError: message });
      throw error;
    }
  },

  disableSkill: async (name) => {
    set({ skillsError: null });
    try {
      const skillName = await api.skillDisable(name);
      await get().syncSkills();
      return skillName;
    } catch (error) {
      const message = errorMessage(error);
      set({ skillsError: message });
      throw error;
    }
  },

  refreshArchived: async () => {
    const { agentId } = get();
    if (!agentId) return;
    set({ archivedLoading: true, archivedError: null });
    try {
      const archived = await api.listArchivedConversations(agentId);
      if (get().agentId === agentId) {
        set((state) => ({
          archivedByAgent: { ...state.archivedByAgent, [agentId]: archived },
          archivedLoading: false,
          archivedError: null,
        }));
      }
    } catch (error) {
      if (get().agentId === agentId) {
        set({ archivedLoading: false, archivedError: errorMessage(error) });
      }
    }
  },

  restoreConversation: async (conversationId) => {
    const { agentId } = get();
    try {
      await api.restoreConversation(conversationId);
      set((state) => {
        if (!agentId) return state;
        const current = state.archivedByAgent[agentId] ?? [];
        return {
          archivedByAgent: {
            ...state.archivedByAgent,
            [agentId]: current.filter((item) => item.id !== conversationId),
          },
        };
      });
      if (agentId) {
        const conversations = await api.listConversations(agentId);
        if (get().agentId === agentId) {
          set({ conversations, conversationsLoaded: true });
        }
      }
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  loadMemory: async () => {
    const { agentId } = get();
    if (!agentId) return;
    if (selectIsCloudOnly(get())) {
      set({
        memory: {
          enabled: true,
          files: [],
          graph: EMPTY_MEMORY_GRAPH,
          loading: false,
          error: cloudOnlyMessage("Memory"),
        },
      });
      return;
    }
    set((state) => ({
      memory: {
        ...(state.memory ?? { enabled: true, files: [], graph: EMPTY_MEMORY_GRAPH }),
        loading: true,
        error: null,
      },
    }));
    try {
      const overview = await api.listMemory(agentId);
      if (get().agentId === agentId) {
        set({
          memory: {
            enabled: overview.enabled,
            files: overview.files,
            graph: overview.graph ?? EMPTY_MEMORY_GRAPH,
            loading: false,
            error: null,
          },
        });
      }
    } catch (error) {
      if (get().agentId !== agentId) return;
      set((state) => ({
        memory: {
          enabled: state.memory?.enabled ?? true,
          files: state.memory?.files ?? [],
          graph: state.memory?.graph ?? EMPTY_MEMORY_GRAPH,
          loading: false,
          error: selectIsCloudOnly(get()) ? cloudOnlyMessage("Memory") : errorMessage(error),
        },
      }));
    }
  },

  loadMemoryActivity: async (force = false) => {
    const { agentId } = get();
    if (!agentId) return;
    if (selectIsCloudOnly(get())) {
      set((state) => ({
        memoryActivityByAgent: {
          ...state.memoryActivityByAgent,
          [agentId]: {
            loading: false,
            loaded: true,
            error: cloudOnlyMessage("Memory"),
            commits: [],
          },
        },
      }));
      return;
    }
    const existing = get().memoryActivityByAgent[agentId];
    if (!force && (existing?.loaded || existing?.loading)) return;
    set((state) => ({
      memoryActivityByAgent: {
        ...state.memoryActivityByAgent,
        [agentId]: {
          loading: true,
          loaded: existing?.loaded ?? false,
          error: null,
          commits: existing?.commits ?? [],
        },
      },
    }));
    try {
      const commits = await api.listMemoryActivity(agentId, force);
      set((state) => ({
        memoryActivityByAgent: {
          ...state.memoryActivityByAgent,
          [agentId]: {
            loading: false,
            loaded: true,
            error: null,
            commits,
          },
        },
      }));
    } catch (error) {
      set((state) => ({
        memoryActivityByAgent: {
          ...state.memoryActivityByAgent,
          [agentId]: {
            loading: false,
            loaded: true,
            error: selectIsCloudOnly(get()) ? cloudOnlyMessage("Memory") : errorMessage(error),
            commits: state.memoryActivityByAgent[agentId]?.commits ?? [],
          },
        },
      }));
    }
  },

  saveMemoryFile: async (path, content) => {
    const { agentId } = get();
    if (!agentId) return;
    await api.writeMemoryFile(agentId, path, content);
    if (path.trim() === "profile.png") void get().loadAgentAvatar(agentId, true);
    await get().loadMemory();
    void get().loadMemoryActivity(true);
  },

  deleteMemoryFile: async (path) => {
    const { agentId } = get();
    if (!agentId) return;
    await api.deleteMemoryFile(agentId, path);
    if (path.trim() === "profile.png") void get().loadAgentAvatar(agentId, true);
    await get().loadMemory();
    void get().loadMemoryActivity(true);
  },

  openSettings: (tab = "general") => {
    set((state) => ({
      view: "settings",
      settingsTab: tab,
      settingsReturnView: state.view === "settings" ? state.settingsReturnView : state.view,
    }));
    void get().loadGeneralPreferences();
  },

  closeSettings: () =>
    set((state) => ({
      view: state.settingsReturnView,
      settingsReturnView: "chat",
    })),

  loadGeneralPreferences: async () => {
    try {
      const prefs = await api.getGeneralPreferences();
      if (prefs) set({ generalPreferences: prefs });
    } catch {
      // Keep current/default preferences if bridge method is unavailable.
    }
  },

  updateGeneralPreferences: async (update) => {
    const previous = get().generalPreferences;
    set({ generalPreferences: { ...previous, ...update } });
    try {
      const saved = await api.updateGeneralPreferences(update);
      if (saved) set({ generalPreferences: saved });
    } catch (error) {
      set({ generalPreferences: previous, notice: errorMessage(error) });
    }
  },

  loadAppearancePreferences: async () => {
    try {
      const prefs = await api.getAppearancePreferences();
      if (prefs) {
        set({ appearancePreferences: prefs });
        applyAppearanceToDocument(prefs);
        writeCachedAppearance(prefs);
      }
    } catch {
      // Keep current/default preferences if bridge method is unavailable.
    }
  },

  updateAppearancePreferences: async (update) => {
    const previous = get().appearancePreferences;
    const optimistic = { ...previous, ...update };
    set({ appearancePreferences: optimistic });
    applyAppearanceToDocument(optimistic);
    writeCachedAppearance(optimistic);
    try {
      const saved = await api.updateAppearancePreferences(update);
      if (saved) {
        set({ appearancePreferences: saved });
        applyAppearanceToDocument(saved);
        writeCachedAppearance(saved);
      }
    } catch (error) {
      set({ appearancePreferences: previous, notice: errorMessage(error) });
      applyAppearanceToDocument(previous);
      writeCachedAppearance(previous);
    }
  },

  pickBackgroundImage: async () => {
    try {
      const saved = await api.pickBackgroundImage();
      if (saved) set({ appearancePreferences: saved });
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  removeBackgroundImage: async () => {
    try {
      const saved = await api.removeBackgroundImage();
      if (saved) set({ appearancePreferences: saved });
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  pickUserPicture: async () => {
    try {
      const saved = await api.pickUserPicture();
      if (saved) set({ appearancePreferences: saved });
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  removeUserPicture: async () => {
    try {
      const saved = await api.removeUserPicture();
      if (saved) set({ appearancePreferences: saved });
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  reconnect: () => {
    void api.reconnect();
  },

  pickCwd: async () => {
    const directory = await api.selectDirectory();
    if (directory) get().setCwd(directory);
  },

  setCwd: (cwd) =>
    set((state) => ({
      cwdOverrides: { ...state.cwdOverrides, [state.activeId ?? NEW_CHAT]: cwd },
    })),

  /** THE single write path for read state — keeps cursors, floors, and any
   *  derived unread signals in sync. Every read-marking flows through here. */
  noteConversationAgent: (conversationId: string, agentId: string) => {
    if (get().conversationAgentIndex[conversationId] === agentId) return;
    set((state) => ({
      conversationAgentIndex: { ...state.conversationAgentIndex, [conversationId]: agentId },
    }));
  },

  advanceReadState: (conversationId: string, seenAt: number) => {
    const agentId = get().agentId;
    void window.bridge
      .markConversationRead({ conversationId, updatedAt: seenAt })
      .then((cursors) => {
        set((state) => {
          const next: Partial<AppState> = { readCursors: cursors };
          // If the conversation's agent is selected and NO loaded
          // conversation is now unread, floor that agent — the sidebar
          // list and the rail dot derive from the same state, so both
          // clear together.
          const convs = state.conversations;
          const stillUnread = convs.some((c) => (cursors[c.id] ?? 0) < c.updatedAt);
          if (agentId && !stillUnread && convs.length > 0) {
            next.agentReadFloors = { ...state.agentReadFloors, [agentId]: Math.max(seenAt, state.agentReadFloors[agentId] ?? 0) };
          }
          return next;
        });
      })
      .catch(() => undefined);
  },

  markConversationRead: (conversationId: string, updatedAt: number) => {
    void window.bridge
      .markConversationRead({ conversationId, updatedAt })
      .then((cursors) => set({ readCursors: cursors }));
  },

  markAllRead: () => {
    const agentId = get().agentId;
    const items = get().conversations.map((c) => ({ conversationId: c.id, updatedAt: Date.now() }));
    if (items.length === 0 && !agentId) return;
    // Floor the agent regardless — mark-all means ALL read, including
    // conversations the list can't see.
    set((state) => ({
      agentReadFloors: agentId
        ? { ...state.agentReadFloors, [agentId]: Date.now() }
        : state.agentReadFloors,
    }));
    if (items.length === 0) return;
    void window.bridge
      .markAllConversationsRead({ items })
      .then((cursors) => set({ readCursors: cursors }));
  },

  togglePinnedConversation: (conversationId: string) => {
    void window.bridge
      .togglePinnedConversation({ conversationId })
      .then((pins) => set({ pinnedConversations: pins }));
  },

  refreshPinnedConversations: () => {
    void window.bridge.getPinnedConversations().then((pins) => {
      set({ pinnedConversations: pins });
    });
  },

  refreshConversationIcons: () => {
    void window.bridge.getConversationIcons().then((icons) => {
      set({ conversationIcons: icons });
    });
  },

  setConversationIcon: (conversationId, icon) => {
    // Optimistic: the picker closes on a local write, not on the round trip.
    const trimmed = icon?.trim() ?? "";
    set((state) => {
      const next = { ...state.conversationIcons };
      if (trimmed) next[conversationId] = trimmed;
      else delete next[conversationId];
      return { conversationIcons: next };
    });
    void window.bridge
      .setConversationIcon({ conversationId, icon: trimmed || null })
      .then((icons) => set({ conversationIcons: icons }))
      .catch(() => undefined);
  },

  refreshRemoteHandover: () => {
    void window.bridge.getRemoteHandover().then((handover) => {
      set({ remoteHandover: handover });
    });
  },

  /** Hydrate persisted per-conversation env picks from settings (the store
   * starts empty; without this every restart fell to mode-default targets). */
  hydrateEnvOverrides: () => {
    void window.bridge
      .getAllConversationEnvs()
      .then((all) => {
        // The NEW_CHAT key's null (an old explicit-sandbox click) must not
        // pin every future chat to sandbox — drop it so the mode default
        // (remote-env = this computer) rules new chats. Conversation-nulls
        // stay: they were deliberate per-chat picks.
        const envOverrides = { ...all };
        if (envOverrides[NEW_CHAT] === null) delete envOverrides[NEW_CHAT];
        set({ envOverrides });
      })
      .catch(() => undefined);
  },

  refreshRemoteAdoption: () => {
    void window.bridge.getRemoteAdoption().then((adoption) => {
      set({ remoteAdoption: adoption });
    });
  },

  refreshExecutionMode: async () => {
    try {
      set({ executionMode: await api.getExecutionMode() });
    } catch {
      // keep current
    }
  },

  refreshComputers: async () => {
    set({ computersLoading: true, computersError: null });
    try {
      const list = await api.listComputers();
      set({ computers: list, computersLoading: false });
    } catch (error) {
      // A failed re-read must NOT clobber the last good list (a transient
      // error during handover races used to blank YOUR COMPUTERS).
      set({ computersLoading: false, computersError: errorMessage(error) });
    }
  },

  pickEnvironment: (selector) => {
    const key = get().activeId ?? NEW_CHAT;
    if (key !== NEW_CHAT && get().chats[key]?.running) {
      set({ notice: "Wait for the current run to finish before changing the environment." });
      return;
    }
    if (key !== NEW_CHAT) {
      void api.setConversationEnv({ conversationId: key, selector }).catch((error) => {
        set({ notice: errorMessage(error) });
      });
    }
    // undefined = inherit the mode default ("This computer" in private mode):
    // CLEAR the override rather than writing a value.
    set((state) => {
      const envOverrides = { ...state.envOverrides };
      if (selector === undefined) delete envOverrides[key];
      else envOverrides[key] = selector;
      return {
        envOverrides,
        notice:
          selector === undefined
            ? "Runs in this conversation now use this computer's app server."
            : `Runs in this conversation now use ${selector ? labelForComputer(selector, state.computers) : "the cloud sandbox"}.`,
      };
    });
  },

  setEnvCwd: (folder) => {
    set((state) => {
      const key = state.activeId ?? NEW_CHAT;
      const target = targetKeyFor(state);
      return { envCwdOverrides: { ...state.envCwdOverrides, [`${key}|${target}`]: folder } };
    });
  },

  setModel: (handle) =>
    set((state) => ({
      modelOverrides: { ...state.modelOverrides, [state.activeId ?? NEW_CHAT]: handle },
    })),

  pickImages: async () => {
    try {
      const { attachments, files, skipped } = await api.selectImages({
        existingCount: get().stagedAttachments.length,
      });
      if (skipped.length > 0) set({ notice: skipped.join("\n") });
      if (attachments.length > 0 || (files && files.length > 0)) {
        set((state) => ({
          stagedAttachments: [...state.stagedAttachments, ...attachments].slice(0, 4),
          stagedFiles: [
            ...state.stagedFiles,
            ...(files ?? []).filter((f) => !state.stagedFiles.some((existing) => existing.path === f.path)),
          ],
        }));
      }
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  pasteImages: async (files) => {
    if (files.length === 0) return;
    try {
      const MAX_BYTES = 25 * 1024 * 1024;
      const pastedImages = await Promise.all(
        files.map(async (file) => ({
          name: file.name || "pasted-image.png",
          bytes: file.size > MAX_BYTES ? new Uint8Array(0) : new Uint8Array(await file.arrayBuffer()),
          byteLength: file.size,
        })),
      );
      const { attachments, skipped } = await api.selectImages({
        pastedImages,
        existingCount: get().stagedAttachments.length,
      });
      if (skipped.length > 0) set({ notice: skipped.join("\n") });
      if (attachments.length > 0) {
        set((state) => ({
          stagedAttachments: [...state.stagedAttachments, ...attachments].slice(0, 4),
        }));
      }
    } catch (error) {
      set({ notice: errorMessage(error) });
    }
  },

  removeAttachment: (id) =>
    set((state) => ({
      stagedAttachments: state.stagedAttachments.filter((attachment) => attachment.id !== id),
    })),

  removeFile: (id) =>
    set((state) => ({
      stagedFiles: state.stagedFiles.filter((file) => file.id !== id),
    })),

  setEffort: (effort) =>
    set((state) => {
      const effortOverrides = { ...state.effortOverrides };
      const key = state.activeId ?? NEW_CHAT;
      // null clears the pick (model default); a value sets it.
      if (effort === null) delete effortOverrides[key];
      else effortOverrides[key] = effort;
      return { effortOverrides };
    }),

  setDraft: (text) =>
    set((state) => ({ drafts: { ...state.drafts, [state.activeId ?? NEW_CHAT]: text } })),

  setNotice: (notice) => set({ notice }),
  setNewAgentOpen: (newAgentOpen) => set({ newAgentOpen }),
  openAgentSettings: () =>
    set((state) => ({
      view: "agentSettings",
      agentSettingsReturnView:
        state.view === "agentSettings" || state.view === "settings"
          ? state.agentSettingsReturnView
          : state.view,
    })),
  closeAgentSettings: () =>
    set((state) => ({
      view: state.agentSettingsReturnView,
      agentSettingsReturnView: "chat",
    })),
  loadAgentAvatar: async (agentId, force = false) => {
    const cached = get().agentAvatars[agentId];
    if (!force && cached !== undefined) return cached;
    const existing = avatarRequests.get(agentId);
    if (!force && existing) return existing;
    const pending = api
      .getAgentAvatar(agentId)
      .catch(() => null)
      .then((url) => {
        const value = typeof url === "string" && url ? url : null;
        set((state) => ({ agentAvatars: { ...state.agentAvatars, [agentId]: value } }));
        return value;
      })
      .finally(() => {
        if (avatarRequests.get(agentId) === pending) avatarRequests.delete(agentId);
      });
    avatarRequests.set(agentId, pending);
    return pending;
  },
}));

// --- Selectors --------------------------------------------------------------

type Selectable = Pick<
  AppState,
  | "settings"
  | "conversations"
  | "cwdOverrides"
  | "envCwdOverrides"
  | "envOverrides"
  | "executionMode"
  | "activeId"
  | "modelOverrides"
  | "agents"
  | "agentId"
>;

/** Working directory the next message in a chat will run in. */
export function targetKeyFor(state: {
  activeId?: string | null;
  envOverrides?: Record<string, ComputerSelectorField | null>;
  executionMode?: "local" | "remote-env" | "cloud-only";
} & Record<string, unknown>): string {
  const activeId = state.activeId ?? null;
  const overrides = state.envOverrides ?? {};
  const mode = state.executionMode ?? "local";
  const key = activeId ?? NEW_CHAT;
  const override = key in overrides ? overrides[key] : undefined;
  if (override === null) return "sandbox";
  if (override !== undefined && typeof override === "object" && "deviceId" in override && override.deviceId) {
    return String(override.deviceId);
  }
  if (override !== undefined) return "remote";
  // No explicit pick: mirror selectEffectiveEnvironment — remote-env's
  // default is this computer's registration, not sandbox.
  if (mode === "remote-env") return "remote";
  return mode === "local" ? "local" : "sandbox";
}

/**
 * Reasoning tiers for a model handle: LIVE catalog capabilities first
 * (reasoning_capabilities.supported_efforts — populated Nov 18 after probing
 * null since Nov 16; the derived table below was wrong in both directions:
 * medium unsupported for glm, max missing). The table remains only as a
 * fallback for rows whose capabilities field is still null.
 */
export function supportedEffortsFor(
  handle: string | null | undefined,
  models?: { handle: string; efforts: string[] | null }[],
): string[] {
  const ALL = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];
  if (!handle) return ALL;
  // Live: exact-handle match wins; same-handle-prefix rows share capabilities.
  const SDK_SENDABLE = ["none", "minimal", "low", "medium", "high", "xhigh"];
  const live = models?.find((m) => m.handle === handle)?.efforts;
  if (live && live.length > 0) {
    // Intersect: catalog-supported AND SDK-sendable. max is catalog-valid but
    // the SDK validator rejects it; a tier without a catalog row fails
    // server-side resolution. Auto (undefined) reaches the model default.
    const sendable = live.filter((e) => SDK_SENDABLE.includes(e));
    return sendable.length > 0 ? sendable : live;
  }
  // Fallback table (derived; used only while the catalog field is null).
  const provider = handle.split("/")[0] ?? "";
  const table: Record<string, string[]> = {
    zai: ["low", "high", "max"],
    "z-ai": ["low", "high", "max"],
    "lc-zai-coding": ["low", "high", "max"],
    openai: ["none", "minimal", "low", "medium", "high"],
    anthropic: ["low", "medium", "high"],
    google: ["low", "medium", "high"],
    deepseek: ["low", "medium", "high"],
  };
  // The fallback is as honest as the live path: filter through the sendable
  // set too — a menu tier that silently no-ops at send is a fake mapping
  // with a label (Uncia finding 3).
  return (table[provider] ?? ALL).filter((e) => SDK_SENDABLE.includes(e));
}

/** The folder the NEXT message uses: environment-scoped pick first, else the
 * legacy conversation cwd (local/default flows), else recent. */
export function selectEffectiveCwd(state: Selectable, key: string): string {
  const target = targetKeyFor(state);
  const envScoped = state.envCwdOverrides?.[`${key}|${target}`];
  if (envScoped) return envScoped;
  // Local/default environments keep the conversation cwd semantics.
  if (target === "local") {
    return (
      state.cwdOverrides[key] ??
      state.conversations.find((item) => item.id === key)?.cwd ??
      state.settings?.recentCwds[0] ??
      state.settings?.defaultCwd ??
      ""
    );
  }
  // Remote/sandbox with no pick yet: empty — the session uses the target's
  // own default (boot_working_directory), NOT another environment's path.
  return "";
}

export function selectCwd(state: Selectable, key: string): string {
  return selectEffectiveCwd(state, key);
}

/** Model the next message in a chat will use. */
export function selectModel(state: Selectable, key: string): string | null {
  return (
    state.modelOverrides[key] ??
    state.conversations.find((item) => item.id === key)?.model ??
    state.agents.find((agent) => agent.id === state.agentId)?.model ??
    null
  );
}

/**
 * Resolve the effective context window: the active agent's limit wins over
 * the selected model's catalog window; returns null when neither is valid.
 */
export function resolveContextWindow(
  agentWindow: number | null | undefined,
  modelWindow: number | null | undefined,
): number | null {
  if (typeof agentWindow === "number" && Number.isFinite(agentWindow) && agentWindow > 0) {
    return agentWindow;
  }
  if (typeof modelWindow === "number" && Number.isFinite(modelWindow) && modelWindow > 0) {
    return modelWindow;
  }
  return null;
}

export function selectIsCloudOnly(state: {
  connection: ConnectionState | null;
  executionMode: "local" | "remote-env" | "cloud-only";
}): boolean {
  return (
    state.connection?.status === "ready" &&
    state.connection.backend !== "remote" &&
    state.executionMode === "cloud-only"
  );
}

export function cloudOnlyMessage(feature: "Memory" | "Skills" | "Schedules"): string {
  return `${feature} needs an Alice app server. Cloud-only mode runs without one — switch to Private server or a self-hosted server.`;
}

export { EMPTY_CHAT };
