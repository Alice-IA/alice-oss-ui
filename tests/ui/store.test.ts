import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AgentSummary,
  AppBridge,
  AppSettings,
  AvailableSkill,
  ChatRow,
  ConversationSummary,
  InstalledSkill,
  ModelOption,
} from "../../src/ui/types";

type Store = typeof import("../../src/ui/store");

const settings: AppSettings = {
  backend: "local",
  serverUrl: "",
  apiBaseUrl: "",
  hasApiKey: false,
  hasServerToken: false,
  hasComposioApiKey: false,
  permissionMode: "standard",
  agentId: "agent-2", lastConversationByAgent: {},
  recentCwds: ["/recent"],
  defaultCwd: "/home",
};

const agents: AgentSummary[] = [
  { id: "agent-1", name: "One", description: null, model: "provider/one" },
  { id: "agent-2", name: "Two", description: null, model: "provider/two" },
];

const conversation = (id: string, extra: Partial<ConversationSummary> = {}): ConversationSummary => ({
  id,
  agentId: "agent-2",
  title: id,
  updatedAt: 1,
  model: null,
  cwd: null,
  ...extra,
});

const assistant = (key: string, text: string): ChatRow => ({ kind: "assistant", key, text });

/** A bridge where every request resolves with something sensible. */
function createBridge() {
  return {
    platform: "darwin",
    onEvent: vi.fn(() => () => undefined),
    checkAuthSession: vi.fn(async () => ({ status: "authenticated" as const, email: "user@example.com" })),
    authLogin: vi.fn(async () => ({ ok: true as const, email: "user@example.com" })),
    authLogout: vi.fn(async () => undefined),
    getSettings: vi.fn(async () => settings),
    updateSettings: vi.fn(async () => settings),
    getConnection: vi.fn(),
    reconnect: vi.fn(),
    listAgents: vi.fn(async () => agents),
    createAgent: vi.fn(),
    getAgent: vi.fn(),
    updateAgent: vi.fn(),
    deleteAgent: vi.fn(async () => undefined),
    getAgentAvatar: vi.fn(async () => null),
    getToolsetPreference: vi.fn(async () => ({ currentToolset: null, currentToolsetPreference: null })),
    updateToolsetPreference: vi.fn(),
    listAgentSecrets: vi.fn(async () => []),
    setAgentSecret: vi.fn(async () => []),
    deleteAgentSecret: vi.fn(async () => []),
    getReflectionSettings: vi.fn(async () => null),
    setReflectionSettings: vi.fn(async () => null),
    listModels: vi.fn(async (): Promise<ModelOption[]> => []),
    listProviders: vi.fn(async () => []),
    connectProvider: vi.fn(),
    disconnectProvider: vi.fn(),
    listMemory: vi.fn(async () => ({ enabled: true, files: [], graph: { nodes: [], edges: [] } })),
    readMemoryFile: vi.fn(),
    writeMemoryFile: vi.fn(),
    deleteMemoryFile: vi.fn(),
    listMemoryHistory: vi.fn(),
    listMemoryActivity: vi.fn(async () => []),
    readMemoryCommitDiff: vi.fn(async () => ""),
    readMemoryFileAt: vi.fn(),
    listSkills: vi.fn(async (): Promise<InstalledSkill[]> => []),
    deleteSkill: vi.fn(async () => undefined),
    listSkillCollection: vi.fn(async () => ({ items: [], error: null })),
    installSkillFromGitHub: vi.fn(async () => ({
      status: "installed" as const,
      skillName: "skill-a",
      folder: "skill-a",
      fileCount: 1,
    })),
    cancelSkillInstall: vi.fn(async () => undefined),
    getAvailableSkills: vi.fn(async (): Promise<AvailableSkill[]> => []),
    syncDeviceStatus: vi.fn(async (): Promise<AvailableSkill[]> => []),
    skillEnable: vi.fn(async () => "skill-a"),
    skillDisable: vi.fn(async () => "skill-a"),
    listConversations: vi.fn(async () => [conversation("conv-1")]),
    listArchivedConversations: vi.fn(async (): Promise<ConversationSummary[]> => []),
    loadHistory: vi.fn(),
    renameConversation: vi.fn(),
    archiveConversation: vi.fn(),
    restoreConversation: vi.fn(async () => undefined),
    sendMessage: vi.fn(),
    stopTurn: vi.fn(),
    respondApproval: vi.fn(),
    selectDirectory: vi.fn(),
    getExecutionMode: vi.fn(),
    listComputers: vi.fn(),
    getConversationEnv: vi.fn(),
    setConversationEnv: vi.fn(),
    setExecutionMode: vi.fn(),
    getRemoteEnvStatus: vi.fn(),
    getRemoteEnvName: vi.fn(),
    setRemoteEnvName: vi.fn(),
    listRemoteDirectory: vi.fn(),
    clearBrowseCache: vi.fn(),
    getConversationCwd: vi.fn(),
    getDefaultDirectory: vi.fn(),
    getTargetFolder: vi.fn(),
    setTargetFolder: vi.fn(),
    listSavedConnections: vi.fn(),
    saveCurrentConnection: vi.fn(),
    switchSavedConnection: vi.fn(),
    deleteSavedConnection: vi.fn(),
    getRemoteAdoption: vi.fn().mockResolvedValue({ kind: "none" }),
    getRemoteHandover: vi.fn().mockResolvedValue({ phase: "stable" }),
    adoptRemoteEnv: vi.fn(),
    getRemoteAuth: vi.fn(),
    openRemoteAuthUrl: vi.fn(),
    getPinnedConversations: vi.fn().mockResolvedValue([]),
    togglePinnedConversation: vi.fn().mockResolvedValue([]),
    getConversationIcons: vi.fn().mockResolvedValue({}),
    setConversationIcon: vi.fn().mockResolvedValue({}),
    selectImages: vi.fn().mockResolvedValue({ attachments: [], skipped: [] }),
    getReadCursors: vi.fn().mockResolvedValue({}),
    markConversationRead: vi.fn().mockResolvedValue({}),
    getOsNotifications: vi.fn().mockResolvedValue(true),
    setOsNotifications: vi.fn().mockResolvedValue(true),
    getGeneralPreferences: vi.fn().mockResolvedValue({
      showReasoning: true,
      showToolExecutions: true,
      showContextGauge: true,
      keepRunningInTray: true,
      osNotifications: true,
      startAtLogin: false,
      loginItem: { openAtLogin: false, supported: true },
      appVersion: "0.3.0",
    }),
    updateGeneralPreferences: vi.fn(async (patch) => ({
      showReasoning: true,
      showToolExecutions: true,
      showContextGauge: true,
      keepRunningInTray: true,
      osNotifications: true,
      startAtLogin: false,
      loginItem: { openAtLogin: false, supported: true },
      appVersion: "0.3.0",
      ...patch,
    })),
    getAppearancePreferences: vi.fn().mockResolvedValue({
      theme: "system",
      textSize: "medium",
      accentColor: null,
      backgroundPath: null,
      backgroundBlur: 4,
      userPicturePath: null,
      backgroundUrl: null,
      userPictureUrl: null,
      userName: null,
    }),
    updateAppearancePreferences: vi.fn(async (patch) => ({
      theme: "system",
      textSize: "medium",
      accentColor: null,
      backgroundPath: null,
      backgroundBlur: 4,
      userPicturePath: null,
      backgroundUrl: null,
      userPictureUrl: null,
      userName: null,
      ...patch,
    })),
    pickBackgroundImage: vi.fn(),
    removeBackgroundImage: vi.fn(),
    pickUserPicture: vi.fn(),
    removeUserPicture: vi.fn(),
    markAllConversationsRead: vi.fn().mockResolvedValue({}),
    listSchedules: vi.fn().mockResolvedValue([]),
    createSchedule: vi.fn(),
    listScheduleRuns: vi.fn().mockResolvedValue({ entries: [], total: 0, offset: 0, limit: 20, hasMore: false, nextOffset: null }),
    updateSchedule: vi.fn(),
    createScheduleConversation: vi.fn(),
    pauseSchedule: vi.fn().mockResolvedValue(undefined),
    resumeSchedule: vi.fn().mockResolvedValue(undefined),
    deleteSchedule: vi.fn().mockResolvedValue(undefined),
    triggerSchedule: vi.fn().mockResolvedValue(undefined),
    getAllConversationEnvs: vi.fn().mockResolvedValue({}),
    getAgentLayout: vi.fn().mockResolvedValue({ order: [], pinned: [] }),
    setAgentLayout: vi.fn().mockResolvedValue({ order: [], pinned: [] }),
    listConversationsFirstPage: vi.fn().mockResolvedValue([]),
    agentRailStatus: vi.fn().mockResolvedValue({ agentId: "", latestAt: null, latestConversationId: null }),
    schedulesByConversation: vi.fn().mockResolvedValue({}),
    listMonitors: vi.fn().mockResolvedValue([]),
    getConversationSystem: vi.fn().mockResolvedValue(null),
    testComposioConnection: vi.fn(),
    listComposioToolkits: vi.fn(),
    listComposioConnectedAccounts: vi.fn(),
    getComposioSessionState: vi.fn().mockResolvedValue({ status: "none" }),
    toggleComposioToolkit: vi.fn(),
    setComposioMasterEnabled: vi.fn(),
    connectComposioToolkit: vi.fn(),
    cancelComposioConnect: vi.fn(),
    attachComposioToAgent: vi.fn(),
    listAgentMcpServers: vi.fn().mockResolvedValue([]),
    addCustomMcpServer: vi.fn(),
    listDirectory: vi.fn().mockResolvedValue({ path: "", folders: [], files: [], hasMore: false, success: true }),
    readTextFile: vi.fn().mockResolvedValue(""),
    readBinaryFile: vi.fn().mockResolvedValue(""),
    openImageAttachment: vi.fn().mockResolvedValue(undefined),
  } satisfies Record<keyof AppBridge, unknown>;
}

let bridge: ReturnType<typeof createBridge>;
let useAppStore: Store["useAppStore"];
let selectCwd: Store["selectCwd"];
let selectModel: Store["selectModel"];

const state = () => useAppStore.getState();
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Bring the store to a connected state with agent-2 selected. */
async function connect() {
  state().handleEvent({
    type: "connection",
    state: { status: "ready", backend: "local", detail: "This computer", providers: false },
  });
  await flush();
}

beforeEach(async () => {
  bridge = createBridge();
  vi.stubGlobal("window", { bridge });
  vi.stubGlobal("crypto", { randomUUID: () => "otid-1" });
  // The store reads the bridge when its module loads, so load it fresh.
  vi.resetModules();
  ({ useAppStore, selectCwd, selectModel } = await import("../../src/ui/store"));
});

describe("connection", () => {
  it("loads agents when the backend becomes ready and selects the remembered one", async () => {
    await connect();
    expect(state().agents).toEqual(agents);
    expect(state().agentId).toBe("agent-2");
    expect(state().conversations.map((item) => item.id)).toEqual(["conv-1"]);
  });

  it("falls back to the first agent when the remembered one is gone", async () => {
    bridge.getSettings.mockResolvedValue({ ...settings, agentId: "deleted" });
    await connect();
    expect(state().agentId).toBe("agent-1");
  });

  it("clears agents and chats when the connection is lost", async () => {
    await connect();
    state().handleEvent({
      type: "connection",
      state: { status: "error", backend: "local", error: "gone" },
    });
    expect(state().agents).toEqual([]);
    expect(state().agentId).toBeNull();
    expect(state().conversations).toEqual([]);
  });

  it("loads providers only when the server keeps its own keys", async () => {
    await connect();
    expect(bridge.listProviders).not.toHaveBeenCalled();

    state().handleEvent({ type: "connection", state: { status: "connecting", backend: "local" } });
    state().handleEvent({
      type: "connection",
      state: { status: "ready", backend: "local", detail: "This computer", providers: true },
    });
    await flush();
    expect(bridge.listProviders).toHaveBeenCalledOnce();
  });
});

describe("models", () => {
  beforeEach(connect);

  it("refreshes on demand and keeps the previous list when the backend is down", async () => {
    const model: ModelOption = { id: "m1", handle: "provider/one", label: "One", efforts: null, defaultEffort: null, reasoningMandatory: null };
    bridge.listModels.mockResolvedValue([model]);
    await state().refreshModels();
    expect(state().models).toEqual([model]);

    bridge.listModels.mockRejectedValue(new Error("provider down"));
    await state().refreshModels();
    expect(state().models).toEqual([model]);
  });

  it("passes the force flag through to the backend", async () => {
    await state().refreshModels(true);
    expect(bridge.listModels).toHaveBeenCalledWith(true);
    await state().refreshModels();
    expect(bridge.listModels).toHaveBeenLastCalledWith(false);
  });
});

describe("turn events", () => {
  it("builds a chat from streamed rows", () => {
    const { handleEvent } = state();
    handleEvent({ type: "turn.started", conversationId: "c" });
    handleEvent({ type: "turn.rows", conversationId: "c", rows: [assistant("a1", "He")] });
    handleEvent({ type: "turn.rows", conversationId: "c", rows: [assistant("a1", "Hello")] });
    handleEvent({ type: "turn.activity", conversationId: "c", activity: "Responding" });

    expect(state().chats.c).toMatchObject({
      running: true,
      activity: "Responding",
      rows: [assistant("a1", "Hello")],
    });
  });

  it("drops the rows of an abandoned attempt when a turn retries", () => {
    const { handleEvent } = state();
    handleEvent({ type: "turn.rows", conversationId: "c", rows: [assistant("a1", "x"), assistant("a2", "y")] });
    handleEvent({ type: "turn.rows.removed", conversationId: "c", keys: ["a2"] });
    expect(state().chats.c?.rows).toEqual([assistant("a1", "x")]);
  });

  it("settles the chat when the turn finishes, keeping any error", () => {
    const { handleEvent } = state();
    handleEvent({ type: "turn.started", conversationId: "c" });
    handleEvent({
      type: "approval.requested",
      conversationId: "c",
      request: { requestId: "r1", toolCallId: null, toolName: "Bash", input: {}, suggestions: [] },
    });
    handleEvent({ type: "turn.finished", conversationId: "c", error: "No credit" });

    expect(state().chats.c).toMatchObject({
      running: false,
      activity: null,
      approvals: [],
      error: "No credit",
    });
  });

  it("tracks approval requests without duplicating a repeated one", () => {
    const { handleEvent } = state();
    const request = { requestId: "r1", toolCallId: null, toolName: "Bash", input: {}, suggestions: [] };
    handleEvent({ type: "approval.requested", conversationId: "c", request });
    handleEvent({ type: "approval.requested", conversationId: "c", request });
    expect(state().chats.c?.approvals).toHaveLength(1);

    handleEvent({ type: "approval.resolved", conversationId: "c", requestId: "r1" });
    expect(state().chats.c?.approvals).toEqual([]);
  });

  it("ignores conversation updates that belong to another agent", async () => {
    await connect();
    state().handleEvent({
      type: "conversation.updated",
      conversation: conversation("other", { agentId: "agent-1" }),
    });
    expect(state().conversations.map((item) => item.id)).toEqual(["conv-1"]);
  });
});

describe("sending", () => {
  beforeEach(connect);

  it("starts a new chat, showing the message before the conversation exists", async () => {
    let finish!: (value: ConversationSummary) => void;
    bridge.sendMessage.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    state().setDraft("build it");

    const sending = state().send("build it");
    expect(state().pendingFirstMessage).toMatchObject({ kind: "user", text: "build it" });
    expect(state().drafts.new).toBeUndefined();
    expect(bridge.sendMessage).toHaveBeenCalledWith({
      agentId: "agent-2",
      conversationId: null,
      text: "build it",
      otid: "otid-1",
      cwd: "/recent",
    });

    // The turn can start streaming before the request that created it returns.
    state().handleEvent({ type: "turn.started", conversationId: "new-conv" });
    state().handleEvent({ type: "turn.rows", conversationId: "new-conv", rows: [assistant("a1", "On it")] });
    finish(conversation("new-conv", { updatedAt: 5 }));
    await sending;

    expect(state().activeId).toBe("new-conv");
    expect(state().pendingFirstMessage).toBeNull();
    expect(state().chats["new-conv"]?.rows.map((row) => row.kind)).toEqual(["user", "assistant"]);
    expect(state().chats["new-conv"]?.running).toBe(true);
    expect(state().conversations[0]?.id).toBe("new-conv");
  });

  it("adds the message to an open chat right away", async () => {
    bridge.sendMessage.mockResolvedValue(conversation("conv-1"));
    useAppStore.setState({ activeId: "conv-1" });

    await state().send("  next step  ");
    expect(state().chats["conv-1"]).toMatchObject({ running: true, error: null });
    expect(state().chats["conv-1"]?.rows).toEqual([
      { kind: "user", key: "user:otid:otid-1", text: "next step", otid: "otid-1" },
    ]);
  });

  it("puts the message back in the composer when sending fails", async () => {
    bridge.sendMessage.mockRejectedValue(new Error("Runtime stopped"));
    useAppStore.setState({ activeId: "conv-1" });

    await state().send("try this");
    expect(state().drafts["conv-1"]).toBe("try this");
    expect(state().notice).toBe("Runtime stopped");
    expect(state().chats["conv-1"]).toMatchObject({ running: false, rows: [] });
  });

  it("does not send blank text; mid-run sends queue instead of blocking", async () => {
    useAppStore.setState({ activeId: "conv-1" });
    state().handleEvent({ type: "turn.started", conversationId: "conv-1" });
    // Mid-run send on an existing conversation now multiplexes (queues).
    await state().send("queued while running");
    expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
    await state().send("   ");
    expect(bridge.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("sends a model only when the user picked a different one for the chat", async () => {
    bridge.sendMessage.mockResolvedValue(conversation("conv-1"));
    useAppStore.setState({
      activeId: "conv-1",
      conversations: [conversation("conv-1", { model: "provider/current" })],
    });

    state().setModel("provider/current");
    await state().send("same model");
    expect(bridge.sendMessage.mock.lastCall?.[0]).not.toHaveProperty("model");

    state().handleEvent({ type: "turn.finished", conversationId: "conv-1" });
    state().setModel("provider/other");
    await state().send("new model");
    expect(bridge.sendMessage.mock.lastCall?.[0]).toMatchObject({ model: "provider/other" });
    expect(state().modelOverrides["conv-1"]).toBeUndefined();
  });
});

describe("selectors", () => {
  beforeEach(connect);

  it("picks a chat's folder: composer choice, then the chat's own, then recent, then home", () => {
    useAppStore.setState({ conversations: [conversation("conv-1", { cwd: "/chat" })] });
    expect(selectCwd(state(), "new")).toBe("/recent");
    expect(selectCwd(state(), "conv-1")).toBe("/chat");

    useAppStore.setState({ activeId: "conv-1" });
    state().setCwd("/picked");
    expect(selectCwd(state(), "conv-1")).toBe("/picked");

    useAppStore.setState({ settings: { ...settings, recentCwds: [] } });
    expect(selectCwd(state(), "new")).toBe("/home");
  });

  it("picks a chat's model: composer choice, then the chat's own, then the agent's default", () => {
    expect(selectModel(state(), "new")).toBe("provider/two");
    useAppStore.setState({ conversations: [conversation("conv-1", { model: "provider/chat" })] });
    expect(selectModel(state(), "conv-1")).toBe("provider/chat");
  });
});

describe("agents", () => {
  beforeEach(connect);

  it("moves to another agent after the selected one is deleted", async () => {
    bridge.listAgents.mockResolvedValue([agents[0]!]);
    bridge.getSettings.mockResolvedValue({ ...settings, agentId: null });
    useAppStore.setState({ view: "agentSettings" });

    await state().deleteAgent();
    expect(bridge.deleteAgent).toHaveBeenCalledWith("agent-2");
    expect(state().view).toBe("chat");
    expect(state().agentId).toBe("agent-1");
  });

  it("shows the empty state when the last agent is deleted", async () => {
    bridge.listAgents.mockResolvedValue([]);
    useAppStore.setState({ activeId: "conv-1", view: "memory" });

    await state().deleteAgent();
    expect(state()).toMatchObject({ agentId: null, activeId: null, view: "chat", conversations: [] });
  });

  it("replaces the agent in the list after an update", async () => {
    bridge.updateAgent.mockResolvedValue({
      ...agents[1]!,
      model: "provider/updated",
      contextWindow: 128_000,
    });
    await state().updateAgent({ model: "provider/updated", contextWindowLimit: 128_000 });
    expect(bridge.updateAgent).toHaveBeenCalledWith("agent-2", {
      model: "provider/updated",
      contextWindowLimit: 128_000,
    });
    expect(state().agents.find((agent) => agent.id === "agent-2")).toMatchObject({
      model: "provider/updated",
      contextWindow: 128_000,
    });
  });
});

describe("archived chats", () => {
  beforeEach(connect);

  it("opens the archived view and loads archived conversations keyed by agent", async () => {
    const archivedItem = conversation("arch-1", { title: "Old chat", archived: true });
    bridge.listArchivedConversations.mockResolvedValue([archivedItem]);

    state().openArchived();
    expect(state().view).toBe("archived");
    await flush();

    expect(bridge.listArchivedConversations).toHaveBeenCalledWith("agent-2");
    expect(state().archivedByAgent["agent-2"]).toEqual([archivedItem]);
  });

  it("restores an archived conversation, removes it from archivedByAgent, and refreshes conversations", async () => {
    const arch1 = conversation("arch-1", { title: "First archived", archived: true });
    const arch2 = conversation("arch-2", { title: "Second archived", archived: true });
    const restored = conversation("arch-1", { title: "First archived", archived: false });
    useAppStore.setState({ archivedByAgent: { "agent-2": [arch1, arch2] } });
    bridge.listConversations.mockResolvedValue([conversation("conv-1"), restored]);

    await state().restoreConversation("arch-1");

    expect(bridge.restoreConversation).toHaveBeenCalledWith("arch-1");
    expect(state().archivedByAgent["agent-2"]).toEqual([arch2]);
    expect(bridge.listConversations).toHaveBeenCalledWith("agent-2");
    expect(state().conversations.map((c) => c.id)).toEqual(["conv-1", "arch-1"]);
  });
});

describe("skills", () => {
  beforeEach(connect);

  it("opens the skills view and loads installed skills from MemFS without blocking on device_status", async () => {
    const installed: InstalledSkill = {
      name: "pdf",
      description: "Read PDFs",
      path: "skills/pdf/SKILL.md",
      size: 200,
    };
    bridge.listSkills.mockResolvedValue([installed]);

    state().openSkills();
    expect(state().view).toBe("skills");
    await flush();

    expect(bridge.listSkills).toHaveBeenCalledWith("agent-2");
    expect(state().installedSkills).toEqual([installed]);
  });

  it("deletes an installed skill and reloads", async () => {
    await state().deleteInstalledSkill("skills/pdf/SKILL.md");
    expect(bridge.deleteSkill).toHaveBeenCalledWith("agent-2", "skills/pdf/SKILL.md");
    expect(bridge.listSkills).toHaveBeenCalledWith("agent-2");
  });

  it("surfaces cloud-only mode message instead of calling app-server endpoints", async () => {
    useAppStore.setState({
      connection: { status: "ready", backend: "cloud", detail: "Letta Cloud (cloud-only)", providers: false },
      executionMode: "cloud-only",
    });

    await state().loadMemory();
    expect(bridge.listMemory).not.toHaveBeenCalled();
    expect(state().memory?.error).toContain("Cloud-only mode runs without one");

    await state().loadSkills();
    expect(bridge.listSkills).not.toHaveBeenCalled();
    expect(state().skillsError).toContain("Cloud-only mode runs without one");
  });

  it("enables and disables skills and surfaces failures", async () => {
    await state().enableSkill("/skills/foo");
    expect(bridge.skillEnable).toHaveBeenCalledWith("/skills/foo");
    expect(bridge.syncDeviceStatus).toHaveBeenCalled();

    await state().disableSkill("foo");
    expect(bridge.skillDisable).toHaveBeenCalledWith("foo");

    bridge.skillEnable.mockRejectedValueOnce(new Error("No SKILL.md found"));
    await expect(state().enableSkill("/bad")).rejects.toThrow("No SKILL.md found");
    expect(state().skillsError).toBe("No SKILL.md found");
  });

  it("updates skills when skills.updated event arrives", () => {
    const skill: AvailableSkill = {
      id: "global:bar",
      name: "bar",
      description: "Bar skill",
      path: "/home/.letta/skills/bar",
      source: "global",
    };
    state().handleEvent({ type: "skills.updated", skills: [skill] });
    expect(state().skills).toEqual([skill]);
  });

  it("installs a skill from GitHub and refreshes installedSkills without manual refresh", async () => {
    const installed: InstalledSkill = {
      name: "morph-warpgrep",
      description: "Fast grep",
      path: "skills/morph-warpgrep/SKILL.md",
      size: 120,
      fileCount: 3,
    };
    bridge.listSkills.mockResolvedValue([installed]);
    bridge.installSkillFromGitHub.mockResolvedValueOnce({
      status: "installed",
      skillName: "morph-warpgrep",
      folder: "morph-warpgrep",
      fileCount: 3,
    });

    const result = await state().installSkillFromGitHub(
      "https://github.com/letta-ai/skills/tree/main/tools/morph-warpgrep",
    );
    expect(result.status).toBe("installed");
    expect(bridge.listSkills).toHaveBeenCalledWith("agent-2");
    expect(state().installedSkills).toEqual([installed]);
  });

  it("refreshes installedSkills on turn.finished when viewing skills and on openSkills after ask", async () => {
    const createdSkill: InstalledSkill = {
      name: "weekly-plan",
      description: "Sunday planning",
      path: "skills/weekly-plan/SKILL.md",
      size: 90,
      fileCount: 1,
    };
    bridge.sendMessage.mockResolvedValue(conversation("conv-1"));
    bridge.listSkills.mockResolvedValue([createdSkill]);

    state().openChat("conv-1");
    await state().send("Create a skill in my skills memory for: weekly planning");
    expect(state().view).toBe("chat");
    expect(bridge.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: "agent-2",
        conversationId: "conv-1",
        text: "Create a skill in my skills memory for: weekly planning",
      }),
    );

    state().openSkills();
    await flush();
    expect(state().installedSkills).toEqual([createdSkill]);

    bridge.listSkills.mockClear();
    state().handleEvent({ type: "turn.finished", conversationId: "conv-1" });
    await flush();
    expect(bridge.listSkills).toHaveBeenCalledWith("agent-2");
  });
});

describe("app settings page", () => {
  beforeEach(connect);

  it("opens as a full-page view, switches tabs, returns to the previous view, and updates general preferences", async () => {
    state().openMemory();
    expect(state().view).toBe("memory");

    state().openSettings("general");
    expect(state().view).toBe("settings");
    expect(state().settingsTab).toBe("general");

    state().openSettings("intentions");
    expect(state().settingsTab).toBe("intentions");

    await state().updateGeneralPreferences({
      showReasoning: false,
      showToolExecutions: false,
      showContextGauge: false,
    });
    expect(bridge.updateGeneralPreferences).toHaveBeenCalledWith({
      showReasoning: false,
      showToolExecutions: false,
      showContextGauge: false,
    });
    expect(state().generalPreferences).toMatchObject({
      showReasoning: false,
      showToolExecutions: false,
      showContextGauge: false,
    });

    state().closeSettings();
    expect(state().view).toBe("memory");
  });
});

describe("refreshChatTail", () => {
  beforeEach(connect);

  it("appends messages written by another client after older history without reordering", async () => {
    const u1: ChatRow = { kind: "user", key: "user:uuid:1", text: "old prompt" };
    const a1: ChatRow = assistant("assistant:uuid:1", "old answer");
    const u2: ChatRow = { kind: "user", key: "user:uuid:2", text: "recent prompt" };
    const a2: ChatRow = assistant("assistant:uuid:2", "recent answer");
    const u3: ChatRow = { kind: "user", key: "user:uuid:3", text: "from cli" };
    const a3: ChatRow = assistant("assistant:uuid:3", "cli reply");

    bridge.loadHistory
      .mockResolvedValueOnce({
        rows: [u1, a1, u2, a2],
        hasMore: false,
        running: false,
        activity: null,
        approvals: [],
      })
      .mockResolvedValueOnce({
        rows: [u2, a2, u3, a3],
        hasMore: true,
        running: false,
        activity: null,
        approvals: [],
      });

    await state().loadHistory("conv-1");
    await state().refreshChatTail("conv-1");

    expect(state().chats["conv-1"]?.rows.map((r) => r.key)).toEqual([
      "user:uuid:1",
      "assistant:uuid:1",
      "user:uuid:2",
      "assistant:uuid:2",
      "user:uuid:3",
      "assistant:uuid:3",
    ]);
  });

  it("recovers on its own within two ticks when loaded is forced to false", async () => {
    const recovered: ChatRow = assistant("assistant:uuid:rec", "recovered");
    useAppStore.setState((prev) => ({
      chats: {
        ...prev.chats,
        "conv-1": {
          rows: [],
          loaded: false,
          loading: false,
          hasMore: false,
          limit: 100,
          running: false,
          activity: null,
          error: null,
          approvals: [],
        },
      },
    }));

    bridge.loadHistory.mockResolvedValue({
      rows: [recovered],
      hasMore: false,
      running: false,
      activity: null,
      approvals: [],
    });

    await state().refreshChatTail("conv-1");
    expect(state().chats["conv-1"]?.loaded).toBe(true);
    expect(state().chats["conv-1"]?.rows).toEqual([recovered]);
  });

  it("warns once per distinct error without surfacing an error in UI state", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      bridge.loadHistory.mockResolvedValueOnce({
        rows: [assistant("a1", "ok")],
        hasMore: false,
        running: false,
        activity: null,
        approvals: [],
      });
      await state().loadHistory("conv-1");

      bridge.loadHistory.mockRejectedValueOnce(new Error("Network down"));
      await state().refreshChatTail("conv-1");
      bridge.loadHistory.mockRejectedValueOnce(new Error("Network down"));
      await state().refreshChatTail("conv-1");
      expect(warnSpy).toHaveBeenCalledTimes(1);

      bridge.loadHistory.mockRejectedValueOnce(new Error("502 Bad Gateway"));
      await state().refreshChatTail("conv-1");
      expect(warnSpy).toHaveBeenCalledTimes(2);

      // Recovery clears the previous error so a recurrence warns once again.
      bridge.loadHistory.mockResolvedValueOnce({
        rows: [assistant("a1", "ok")],
        hasMore: false,
        running: false,
        activity: null,
        approvals: [],
      });
      await state().refreshChatTail("conv-1");

      bridge.loadHistory.mockRejectedValueOnce(new Error("Network down"));
      await state().refreshChatTail("conv-1");
      expect(warnSpy).toHaveBeenCalledTimes(3);
      expect(state().chats["conv-1"]?.error).toBeNull();
      expect(state().notice).toBeNull();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it("refreshes the active agent contextWindow during tail polling without resetting activeId", async () => {
    bridge.loadHistory.mockResolvedValue({
      rows: [assistant("a1", "ok")],
      hasMore: false,
      running: false,
      activity: null,
      approvals: [],
    });
    bridge.getAgent.mockResolvedValue({
      ...agents[1]!,
      contextWindow: 1_000_000,
      system: "",
    });
    state().openChat("conv-1");
    await flush();

    await state().refreshChatTail("conv-1");
    await flush();

    expect(state().activeId).toBe("conv-1");
    expect(state().agents.find((a) => a.id === "agent-2")?.contextWindow).toBe(1_000_000);
  });

  it("widens the tail fetch when another client wrote a long turn past the 30-message tail window", async () => {
    const a1: ChatRow = assistant("assistant:uuid:1", "Mi recomendación concreta");
    const uMissing: ChatRow = {
      kind: "user",
      key: "user:otid:o-antes",
      otid: "o-antes",
      text: "Antes de empezar a hacer algo, quiero bien desglosado la entrega A",
    };
    const a2: ChatRow = assistant("assistant:uuid:2", "Listo lo de los documentos");

    bridge.loadHistory
      // Initial load: ends at a1
      .mockResolvedValueOnce({
        rows: [a1],
        hasMore: false,
        running: false,
        activity: null,
        approvals: [],
      })
      // 30-message tail: disjoint because >30 tool messages sit between a1 and a2
      .mockResolvedValueOnce({
        rows: [a2],
        hasMore: true,
        running: false,
        activity: null,
        approvals: [],
      })
      // Widened fetch (100): bridges back to a1 and includes uMissing
      .mockResolvedValueOnce({
        rows: [a1, uMissing, a2],
        hasMore: true,
        running: false,
        activity: null,
        approvals: [],
      });

    await state().loadHistory("conv-1");
    await state().refreshChatTail("conv-1");

    expect(bridge.loadHistory).toHaveBeenNthCalledWith(2, "conv-1", 30);
    expect(bridge.loadHistory).toHaveBeenNthCalledWith(3, "conv-1", 100);
    expect(state().chats["conv-1"]?.rows.map((r) => r.key)).toEqual([
      "assistant:uuid:1",
      "user:otid:o-antes",
      "assistant:uuid:2",
    ]);
  });
});
