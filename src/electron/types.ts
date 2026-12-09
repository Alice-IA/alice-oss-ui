/**
 * The contract between the Electron main process and the renderer.
 * Types only - the renderer imports this file with `import type`.
 */

import type { PermissionMode } from "@letta-ai/letta-agent-sdk";

export type { PermissionMode };

/**
 * Where agents live and where their tools run:
 * - local:  agents stored on this machine, tools run on this machine
 * - cloud:  agents stored in Letta Cloud, tools run on this machine
 * - remote: a self-hosted Letta app server owns both
 */
export type BackendKind = "local" | "cloud" | "remote";

export type AppSettings = {
  backend: BackendKind;
  serverUrl: string;
  apiBaseUrl: string;
  /** Secrets never leave the main process; the renderer only learns whether one is set. */
  hasApiKey: boolean;
  hasServerToken: boolean;
  hasComposioApiKey: boolean;
  permissionMode: PermissionMode;
  /** Agent selected for the current backend. */
  agentId: string | null;
  /** Agent id -> last-open conversation id. */
  lastConversationByAgent: Record<string, string>;
  recentCwds: string[];
  defaultCwd: string;
};

export type SettingsUpdate = {
  backend?: BackendKind;
  serverUrl?: string;
  apiBaseUrl?: string;
  /** A string replaces the saved secret, null clears it, undefined keeps it. */
  apiKey?: string | null;
  serverToken?: string | null;
  composioApiKey?: string | null;
  permissionMode?: PermissionMode;
  agentId?: string | null;
  /** Merge-in: agent id -> last-open conversation id. */
  lastConversationByAgent?: Record<string, string>;
};

export type GeneralSettings = {
  showReasoning: boolean;
  showToolExecutions: boolean;
  showContextGauge: boolean;
  keepRunningInTray: boolean;
  osNotifications: boolean;
  startAtLogin: boolean;
};

export type GeneralSettingsUpdate = Partial<GeneralSettings>;

export type LoginItemStatus = {
  openAtLogin: boolean;
  supported: boolean;
  reason?: string;
};

export type GeneralPreferences = GeneralSettings & {
  loginItem: LoginItemStatus;
  appVersion: string;
};

export type ThemeMode = "system" | "light" | "dark";
export type TextSize = "small" | "medium" | "large";

export type AppearanceSettings = {
  theme: ThemeMode;
  textSize: TextSize;
  accentColor: string | null;
  backgroundPath: string | null;
  backgroundBlur: number;
  userPicturePath: string | null;
};

export type AppearanceSettingsUpdate = {
  theme?: ThemeMode;
  textSize?: TextSize;
  accentColor?: string | null;
  backgroundPath?: string | null;
  backgroundBlur?: number;
  userPicturePath?: string | null;
};

export type AppearancePreferences = AppearanceSettings & {
  backgroundUrl: string | null;
  userPictureUrl: string | null;
  userName: string | null;
};

import type { ComputerSummary, ComputerSelectorField, ConversationEnv } from "./libs/env.js";
export type { ComputerSummary, ComputerSelectorField, ConversationEnv };
/** A saved connection: a named snapshot of the flat connection settings. */
export type SavedConnection = {
  id: string;
  name: string;
  backend: BackendKind;
  apiBaseUrl?: string;
  serverUrl?: string;
  /** Unix ms of the last switch to this connection (most-recent sorts first). */
  usedAt: number;
};

export type ConnectionState =
  | { status: "connecting"; backend: BackendKind }
  | {
      status: "ready";
      backend: BackendKind;
      detail: string;
      /** True when the server keeps its own model provider keys (the local backend). */
      providers: boolean;
    }
  | { status: "error"; backend: BackendKind; error: string };

export type AgentSummary = {
  id: string;
  name: string;
  description: string | null;
  model: string | null;
  /** Agent model_settings.context_window_limit when reported, or null if unknown. */
  contextWindow?: number | null;
};

export type AgentDetails = AgentSummary & {
  /** The agent's full system prompt. */
  system: string;
};

/** Fields left out are not changed. Identity fields (name, description, system) are read-only. */
export type AgentUpdate = {
  /** Default model for new chats. */
  model?: string;
  /** Context window limit in tokens. */
  contextWindowLimit?: number;
};

export type ToolsetName = "codex" | "default" | "letta" | "none";
export type ToolsetPreference = ToolsetName | "auto";
export type ToolsetState = {
  currentToolset: ToolsetName | null;
  currentToolsetPreference: ToolsetPreference | null;
};

export type ReflectionTriggerMode = "off" | "step-count" | "compaction-event";
export type ReflectionMergeMode = "auto" | "explicit";
export type ReflectionSettings = {
  trigger: ReflectionTriggerMode;
  stepCount: number;
  merge: ReflectionMergeMode;
  mergeInstructions?: string;
};

export type ModelOption = {
  id: string;
  handle: string;
  label: string;
  /** Live catalog reasoning_capabilities (null when the field is unpopulated). */
  efforts: string[] | null;
  defaultEffort: string | null;
  reasoningMandatory: boolean | null;
  /** Model context window size in tokens from updateArgs.context_window, or null if unknown. */
  contextWindow?: number | null;
};

export type ProviderField = {
  key: string;
  label: string;
  placeholder: string | null;
  secret: boolean;
  required: boolean;
};

export type ProviderAuthMethod = {
  id: string;
  label: string;
  description: string;
  fields: ProviderField[];
};

export type ProviderSummary = {
  id: string;
  name: string;
  description: string;
  /** Subscription sign-in. These are connected from the Letta CLI, not here. */
  oauth: boolean;
  fields: ProviderField[];
  /** Set instead of `fields` when a provider offers more than one way to authenticate. */
  authMethods: ProviderAuthMethod[];
  connections: Array<{ name: string; authType: "api" | "oauth" | null; baseUrl: string | null }>;
};

export type MemoryFile = {
  /** Path relative to the agent's memory folder. */
  path: string;
  /** System files are always in the agent's context. */
  system: boolean;
  description: string | null;
  /** The body, without the file's header. Use readMemoryFile for the whole file. */
  content: string;
  size: number;
  kind: string;
  mimeType?: string | null;
};

export type MemoryGraphNode = {
  path: string;
  label: string;
  region: string;
  size: number;
  isSystem: boolean;
  linkCount: number;
};

export type MemoryGraphEdgeKind = "link" | "contains";

export type MemoryGraphEdge = {
  source: string;
  target: string;
  kind: MemoryGraphEdgeKind;
};

export type MemoryGraph = {
  nodes: MemoryGraphNode[];
  edges: MemoryGraphEdge[];
};

export type MemoryOverview = {
  /** False for agents that do not use file-based memory. */
  enabled: boolean;
  files: MemoryFile[];
  graph: MemoryGraph;
};

export type MemoryCommit = {
  sha: string;
  message: string;
  timestamp: number;
  author: string | null;
};

export type MemoryActivityCommit = {
  sha: string;
  message: string;
  timestamp: string;
  author_name: string | null;
};

export type InstalledSkill = {
  name: string;
  description: string;
  path: string;
  size: number;
  fileCount?: number;
  needsSetup?: boolean;
};

export type CollectionSkill = {
  id: string;
  category: string;
  folderName: string;
  repoPath: string;
  url: string;
  name: string;
  description: string;
  fileCount: number;
  needsSetup?: boolean;
};

export type SkillCollectionResult = {
  items: CollectionSkill[];
  error: string | null;
};

export type SkillInstallResult =
  | {
      status: "installed";
      skillName: string;
      folder: string;
      fileCount: number;
    }
  | {
      status: "conflict";
      skillName: string;
      folder: string;
      existingPath: string;
    }
  | {
      status: "cancelled";
    };

export type SkillSource = "bundled" | "global" | "agent" | "project";

export type AvailableSkill = {
  id: string;
  name: string;
  description: string;
  path: string;
  source: SkillSource;
};

export type ListDirectoryOptions = {
  includeFiles?: boolean;
  limit?: number;
  offset?: number;
};

export type DirectoryListing = {
  path: string;
  folders: string[];
  files?: string[];
  hasMore: boolean;
  total?: number;
  success: boolean;
  error?: string;
};

export type ConversationSummary = {
  id: string;
  agentId: string;
  title: string;
  updatedAt: number;
  model: string | null;
  cwd: string | null;
  archived?: boolean;
  /** True for the agent's default conversation ("Main chat"), keyed by agentId. */
  isDefault?: boolean;
};

export type ChatAttachment = {
  id: string;
  name: string;
  data: string;
  mediaType: string;
  width?: number;
  height?: number;
};

export type ChatTextRow = {
  kind: "user" | "assistant" | "reasoning";
  key: string;
  text: string;
  /** Correlates an optimistic user row with the message Letta persists. */
  otid?: string;
  /** ISO 8601 timestamp from persisted history or first-seen client clock for live rows. */
  date?: string;
  attachments?: ChatAttachment[];
  /** Count of stripped attachment markers when image bytes are unavailable. */
  missingAttachmentCount?: number;
};

export type ChatToolRow = {
  kind: "tool_call";
  key: string;
  toolCallId: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  status: "streaming" | "ready" | "complete";
  result?: { content: string; isError: boolean };
};

export type ChatRow = ChatTextRow | ChatToolRow;

export type ApprovalRequest = {
  requestId: string;
  toolCallId: string | null;
  toolName: string;
  input: Record<string, unknown>;
  /** "Don't ask again" style grants offered by the runtime. */
  suggestions: Array<{ id: string; text: string }>;
};

export type ApprovalDecision =
  | { behavior: "allow"; updatedInput?: Record<string, unknown>; suggestionIds?: string[] }
  | { behavior: "deny"; message?: string };

export type HistoryResult = {
  rows: ChatRow[];
  hasMore: boolean;
  running: boolean;
  activity: string | null;
  approvals: ApprovalRequest[];
};

export type SendMessageInput = {
  agentId: string;
  /** null starts a new conversation. */
  conversationId: string | null;
  text: string;
  otid: string;
  cwd: string;
  model?: string;
  /** Execution target for this turn: a computer selector (sandbox = omit). */
  computer?: import("@letta-ai/letta-agent-sdk").ComputerSelector;
  /** Reasoning tier for the session target (absent = model default). */
  /** Wire accepts "max" (CLI catalog validator) though the SDK type omits it. */
  reasoningEffort?: import("@letta-ai/letta-agent-sdk").ReasoningEffort | "max";
  /** Image attachments: intake-processed JPEG views. */
  attachments?: import("./libs/attachments.js").AttachmentView[];
};

export type McpServerStatus = {
  name: string;
  status: string;
};

export type ConversationSystemSnapshot = {
  mcp_servers: McpServerStatus[];
  tools: string[];
  cwd: string;
  permission_mode: string;
  memfs_enabled?: boolean;
};

export type AgentMcpServerSummary =
  | {
      name: string;
      transport: "http" | "sse";
      url: string;
      headerKeys: string[];
    }
  | {
      name: string;
      transport: "stdio";
      command: string;
      args: string[];
      envKeys: string[];
    };

export type CustomMcpServerInput = {
  name: string;
  transport: "http" | "sse" | "stdio";
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
};

export type ComposioToolkit = {
  slug: string;
  name: string;
  description: string;
  logo: string;
  categories: string[];
  auth_schemes: string[];
  no_auth: boolean;
  auth_guide_url?: string | null;
  tools_count: number;
  type: string;
  toolkit_type: string;
};

export type ComposioToolkitPage = {
  items: ComposioToolkit[];
  next_cursor: string | null;
  total_items: number;
};

export type ComposioAuthConfig = {
  id: string;
  type: "default" | "custom";
  auth_scheme: string;
  is_composio_managed: boolean;
  status: string;
  toolkit: { slug: string; name: string };
};

export type ComposioConnectedAccount = {
  id: string;
  toolkitSlug: string;
  status: string;
  authConfigId: string;
  isDisabled: boolean;
  createdAt: string;
  updatedAt: string;
  /** Number of ACTIVE accounts deduplicated into this toolkit row. */
  accountCount?: number;
};

export type ComposioAccountSummary = {
  active: ComposioConnectedAccount[];
  expired: ComposioConnectedAccount[];
};

export type ComposioSessionState =
  | { status: "none" }
  | { status: "ok"; sessionId: string; enabledToolkits: string[] | null }
  | { status: "unreadable"; sessionId: string; error: string };

export type ConnectComposioResult = {
  connectedAccountId: string | null;
  toolkitSlug: string;
  status: string;
  sessionId: string;
  restartRequired: boolean;
  authConfigId?: string | null;
  redirectUrl?: string | null;
  skippedAuth?: boolean;
};

/** Main -> renderer push events. */
// (remote_auth variant appended below)
export type AppEvent =
  | { type: "remote_adoption"; adoption: import("./libs/remote-env.js").AdoptedState }
  | { type: "remote_handover"; handover: import("./libs/remote-env.js").HandoverState }
  | { type: "remote_auth"; auth: import("./libs/remote-env.js").RemoteAuthState }
  | { type: "connection"; state: ConnectionState }
  | { type: "turn.started"; conversationId: string; agentId?: string }
  | { type: "turn.rows"; conversationId: string; rows: ChatRow[] }
  | { type: "turn.rows.removed"; conversationId: string; keys: string[] }
  | { type: "turn.activity"; conversationId: string; activity: string | null }
  | {
      type: "turn.finished";
      conversationId: string;
      error?: string;
      usage?: {
        contextTokens: number | null;
        promptTokens?: number | null;
        completionTokens?: number | null;
      };
    }
  | { type: "approval.requested"; conversationId: string; agentId?: string; request: ApprovalRequest }
  | { type: "approval.resolved"; conversationId: string; requestId: string }
  | { type: "conversation.updated"; conversation: ConversationSummary }
  | { type: "conversation.system"; conversationId: string; system: ConversationSystemSnapshot }
  | { type: "skills.updated"; skills: AvailableSkill[] }
  | {
      type: "skills.install_progress";
      installId: string;
      phase: "fetching" | "writing";
      completed: number;
      total: number;
      skillName?: string;
    }
  | { type: "menu"; command: "new-chat" | "settings" };

/** Renderer -> main requests. Every method is an `ipcRenderer.invoke` round trip. */
export type ExecutionMode = "local" | "remote-env" | "cloud-only";

export type RemoteEnvStatus = { running: boolean; effectiveName: string | null; connectionId: string | null };

/**
 * Auth session state exposed to the renderer.
 * The accessToken NEVER leaves the main process; the renderer only learns the
 * session status and the signed-in email.
 */
export type AuthSessionCheckResult =
  | { status: "authenticated"; email: string }
  | { status: "unauthenticated" }
  | { status: "network_error"; message: string };

export type AuthLoginInput = {
  email: string;
  password: string;
};

export type AuthLoginResult =
  | { ok: true; email: string; persistenceWarning?: string }
  | { ok: false; message: string };

export type AppRequests = {
  checkAuthSession(): AuthSessionCheckResult;
  authLogin(input: AuthLoginInput): AuthLoginResult;
  authLogout(): void;
  getSettings(): AppSettings;
  listComputers(): ComputerSummary[];
  getConversationEnv(conversationId: string): ConversationEnv;
  getAllConversationEnvs(): Record<string, ComputerSelectorField | null>;
  getAgentLayout(): { order: string[]; pinned: string[] };
  listMonitors(input: { conversationId: string }): Array<{ id: string; description: string | null; status: string | null; kind: string | null }> | Array<{ id: string; description: string; status: "unavailable"; kind: "error" }>;
  getConversationSystem(conversationId: string): ConversationSystemSnapshot | null;
  testComposioConnection(input?: { apiKey?: string }): { ok: boolean; totalItems?: number; error?: string };
  listComposioToolkits(input?: { search?: string; limit?: number; cursor?: string | null }): ComposioToolkitPage;
  listComposioConnectedAccounts(agentId: string): ComposioAccountSummary;
  getComposioSessionState(agentId: string): ComposioSessionState;
  toggleComposioToolkit(input: { agentId: string; toolkitSlug: string; enabled: boolean }): {
    sessionId: string;
    enabledToolkits: string[];
  };
  setComposioMasterEnabled(input: { agentId: string; enabled: boolean }): {
    enabled: boolean;
    enabledToolkits?: string[];
  };
  connectComposioToolkit(input: {
    agentId: string;
    toolkitSlug: string;
    toolkit?: Partial<ComposioToolkit>;
  }): ConnectComposioResult;
  cancelComposioConnect(agentId: string): void;
  attachComposioToAgent(agentId: string): { sessionId: string; settingsPath: string; backupPath: string };
  listAgentMcpServers(agentId: string): AgentMcpServerSummary[];
  addCustomMcpServer(input: { agentId: string; server: CustomMcpServerInput }): { settingsPath: string; backupPath: string };
  agentRailStatus(input: { agentId: string }): Promise<{ agentId: string; latestAt: string | null; latestConversationId: string | null }>;
  setAgentLayout(input: { order: string[]; pinned: string[] }): { order: string[]; pinned: string[] };
  setConversationEnv(input: {
    conversationId: string;
    /** null = cloud sandbox; undefined = inherit the mode default. */
    selector: ComputerSelectorField | null | undefined;
  }): ConversationEnv;
  getExecutionMode(): ExecutionMode;
  getRemoteEnvName(): string;
  listRemoteDirectory(input: {
    /** null = the SDK-managed sandbox; else a computer selector. */
    selector: import("@letta-ai/letta-agent-sdk").ComputerSelector | null;
    path: string;
  }): string[];
  getConversationCwd(conversationId: string): string | null;
  clearBrowseCache(): void;
  schedulesByConversation(input: { agentId: string }): Record<string, Array<{ id: string; name: string; status?: string }>>;
  listSchedules(input: { agentId: string }): Promise<import("./libs/schedules.js").CronTask[]>;
  createSchedule(input: import("./libs/schedules.js").CreateScheduleInput): Promise<import("./libs/schedules.js").CronTask>;
  listScheduleRuns(input: { taskId: string; limit?: number; offset?: number }): Promise<import("./libs/schedules.js").CronRunLogPage>;
  updateSchedule(input: import("./libs/schedules.js").UpdateScheduleInput): Promise<import("./libs/schedules.js").CronTask>;
  createScheduleConversation(input: { agentId: string; title: string }): Promise<{ id: string; title: string }>;
  pauseSchedule(input: { taskId: string }): Promise<void>;
  resumeSchedule(input: { taskId: string }): Promise<void>;
  deleteSchedule(input: { taskId: string }): Promise<void>;
  triggerSchedule(input: { taskId: string }): Promise<void>;
  selectImages(input?: {
    pastedImages?: import("./libs/attachments.js").PastedImageInput[];
    existingCount?: number;
  }): Promise<{
    attachments: import("./libs/attachments.js").AttachmentView[];
    files?: import("./libs/attachments.js").FileAttachment[];
    skipped: string[];
  }>;
  getPinnedConversations(): string[];
  togglePinnedConversation(input: { conversationId: string }): string[];
  getConversationIcons(): Record<string, string>;
  setConversationIcon(input: { conversationId: string; icon: string | null }): Record<string, string>;
  getReadCursors(): Record<string, number>;
  markConversationRead(input: { conversationId: string; updatedAt: number }): Record<string, number>;
  markAllConversationsRead(input: {
    items: Array<{ conversationId: string; updatedAt: number }>;
  }): Record<string, number>;
  getOsNotifications(): boolean;
  setOsNotifications(input: { enabled: boolean }): boolean;
  getGeneralPreferences(): GeneralPreferences;
  updateGeneralPreferences(update: GeneralSettingsUpdate): GeneralPreferences;
  getAppearancePreferences(): AppearancePreferences;
  updateAppearancePreferences(update: AppearanceSettingsUpdate): AppearancePreferences;
  pickBackgroundImage(): AppearancePreferences;
  removeBackgroundImage(): AppearancePreferences;
  pickUserPicture(): AppearancePreferences;
  removeUserPicture(): AppearancePreferences;
  getDefaultDirectory(input: {
    selector: import("@letta-ai/letta-agent-sdk").ComputerSelector | null;
  }): string;
  getTargetFolder(input: { targetKey: string }): string | null;
  setTargetFolder(input: { targetKey: string; folder: string | null }): string | null;
  setRemoteEnvName(input: { name: string }): string;
  setExecutionMode(mode: ExecutionMode): ExecutionMode;
  getRemoteEnvStatus(): RemoteEnvStatus;
  getRemoteAdoption(): import("./libs/remote-env.js").AdoptedState;
  getRemoteHandover(): import("./libs/remote-env.js").HandoverState;
  getRemoteAuth(): import("./libs/remote-env.js").RemoteAuthState;
  openRemoteAuthUrl(input: { url: string }): boolean;
  adoptRemoteEnv(): import("./libs/remote-env.js").AdoptedState;
  updateSettings(update: SettingsUpdate): AppSettings;
  listSavedConnections(): SavedConnection[];
  saveCurrentConnection(name: string): SavedConnection[];
  switchSavedConnection(input: { id: string }): SavedConnection[];
  deleteSavedConnection(input: { id: string }): SavedConnection[];
  getConnection(): ConnectionState;
  reconnect(): ConnectionState;
  listAgents(): AgentSummary[];
  createAgent(input: { name: string; model?: string }): AgentSummary;
  getAgent(agentId: string): AgentDetails;
  updateAgent(agentId: string, update: AgentUpdate): AgentSummary;
  deleteAgent(agentId: string): void;
  getAgentAvatar(agentId: string): string | null;
  getToolsetPreference(input: { agentId: string; conversationId: string }): ToolsetState;
  updateToolsetPreference(input: {
    agentId: string;
    conversationId: string;
    preference: ToolsetPreference;
  }): ToolsetState;
  listAgentSecrets(agentId: string): string[];
  setAgentSecret(input: { agentId: string; key: string; value: string }): string[];
  deleteAgentSecret(input: { agentId: string; key: string }): string[];
  getReflectionSettings(input: { agentId: string; conversationId: string }): ReflectionSettings | null;
  setReflectionSettings(input: {
    agentId: string;
    conversationId: string;
    settings: ReflectionSettings;
  }): ReflectionSettings | null;
  listModels(refresh?: boolean): ModelOption[];
  listProviders(): ProviderSummary[];
  connectProvider(input: {
    providerId: string;
    authMethodId?: string;
    fields: Record<string, string>;
  }): ProviderSummary[];
  disconnectProvider(input: { providerId: string; providerName?: string }): ProviderSummary[];
  listMemory(agentId: string): MemoryOverview;
  readMemoryFile(agentId: string, path: string): string;
  writeMemoryFile(
    agentId: string,
    path: string,
    content: string,
    options?: { encoding?: "utf8" | "base64" },
  ): void;
  deleteMemoryFile(agentId: string, path: string): void;
  listMemoryHistory(agentId: string, path?: string, limit?: number): MemoryCommit[];
  listMemoryActivity(agentId: string, forceRefresh?: boolean): MemoryActivityCommit[];
  readMemoryCommitDiff(agentId: string, sha: string): string;
  readMemoryFileAt(agentId: string, path: string, sha: string): string;
  listSkills(agentId: string): InstalledSkill[];
  deleteSkill(agentId: string, skillPath: string): void;
  listSkillCollection(forceRefresh?: boolean): SkillCollectionResult;
  installSkillFromGitHub(input: {
    agentId: string;
    url: string;
    installId: string;
    overwrite?: boolean;
  }): SkillInstallResult;
  cancelSkillInstall(installId: string): void;
  getAvailableSkills(): AvailableSkill[];
  syncDeviceStatus(input?: { agentId?: string | null; conversationId?: string | null }): AvailableSkill[];
  skillEnable(skillPath: string): string;
  skillDisable(name: string): string;
  listDirectory(path: string, options?: ListDirectoryOptions): DirectoryListing;
  readTextFile(path: string): string;
  readBinaryFile(path: string): string;
  listConversations(agentId: string): ConversationSummary[];
  listConversationsFirstPage(agentId: string): ConversationSummary[];
  listArchivedConversations(agentId: string): ConversationSummary[];
  loadHistory(conversationId: string, limit: number): HistoryResult;
  renameConversation(conversationId: string, title: string): ConversationSummary;
  archiveConversation(conversationId: string): void;
  restoreConversation(conversationId: string): void;
  sendMessage(input: SendMessageInput): ConversationSummary;
  stopTurn(conversationId: string): void;
  respondApproval(conversationId: string, requestId: string, decision: ApprovalDecision): void;
  openImageAttachment(input: { data: string; mediaType: string; name?: string }): void;
  selectDirectory(): string | null;
};

export type AppBridge = {
  [K in keyof AppRequests]: (
    ...args: Parameters<AppRequests[K]>
  ) => Promise<ReturnType<AppRequests[K]>>;
} & {
  onEvent(listener: (event: AppEvent) => void): () => void;
  platform: string;
};
