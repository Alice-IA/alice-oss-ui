import { beforeEach, describe, expect, it, vi } from "vitest";
import { groupMcpTools, isConnectorReady } from "../../src/ui/lib/connectors";
import type { AppBridge, ConversationSystemSnapshot } from "../../src/ui/types";

type Store = typeof import("../../src/ui/store");

function createBridge(
  getConversationSystem = vi.fn<() => Promise<ConversationSystemSnapshot | null>>().mockResolvedValue(null),
) {
  return {
    platform: "darwin",
    onEvent: vi.fn(() => () => undefined),
    checkAuthSession: vi.fn(async () => ({ status: "authenticated" as const, email: "user@example.com" })),
    authLogin: vi.fn(async () => ({ ok: true as const, email: "user@example.com" })),
    authLogout: vi.fn(async () => undefined),
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    getConnection: vi.fn(),
    reconnect: vi.fn(),
    listAgents: vi.fn(),
    createAgent: vi.fn(),
    getAgent: vi.fn(),
    updateAgent: vi.fn(),
    deleteAgent: vi.fn(),
    getAgentAvatar: vi.fn().mockResolvedValue(null),
    getToolsetPreference: vi.fn().mockResolvedValue({ currentToolset: null, currentToolsetPreference: null }),
    updateToolsetPreference: vi.fn(),
    listAgentSecrets: vi.fn().mockResolvedValue([]),
    setAgentSecret: vi.fn().mockResolvedValue([]),
    deleteAgentSecret: vi.fn().mockResolvedValue([]),
    getReflectionSettings: vi.fn().mockResolvedValue(null),
    setReflectionSettings: vi.fn().mockResolvedValue(null),
    listModels: vi.fn(),
    listProviders: vi.fn(),
    connectProvider: vi.fn(),
    disconnectProvider: vi.fn(),
    listMemory: vi.fn(),
    readMemoryFile: vi.fn(),
    writeMemoryFile: vi.fn(),
    deleteMemoryFile: vi.fn(),
    listMemoryHistory: vi.fn(),
    listMemoryActivity: vi.fn(async () => []),
    readMemoryCommitDiff: vi.fn(async () => ""),
    readMemoryFileAt: vi.fn(),
    listSkills: vi.fn(),
    deleteSkill: vi.fn(),
    listSkillCollection: vi.fn(),
    installSkillFromGitHub: vi.fn(),
    cancelSkillInstall: vi.fn(),
    getAvailableSkills: vi.fn(),
    syncDeviceStatus: vi.fn(),
    skillEnable: vi.fn(),
    skillDisable: vi.fn(),
    listConversations: vi.fn(),
    listConversationsFirstPage: vi.fn(),
    listArchivedConversations: vi.fn(),
    loadHistory: vi.fn().mockResolvedValue({
      rows: [],
      hasMore: false,
      running: false,
      activity: null,
      approvals: [],
    }),
    renameConversation: vi.fn(),
    archiveConversation: vi.fn(),
    restoreConversation: vi.fn(),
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
    getRemoteAdoption: vi.fn(),
    getRemoteHandover: vi.fn(),
    adoptRemoteEnv: vi.fn(),
    getRemoteAuth: vi.fn(),
    openRemoteAuthUrl: vi.fn(),
    getPinnedConversations: vi.fn(),
    togglePinnedConversation: vi.fn(),
    getConversationIcons: vi.fn().mockResolvedValue({}),
    setConversationIcon: vi.fn().mockResolvedValue({}),
    selectImages: vi.fn(),
    getReadCursors: vi.fn(),
    markConversationRead: vi.fn().mockResolvedValue({}),
    getOsNotifications: vi.fn(),
    setOsNotifications: vi.fn(),
    getGeneralPreferences: vi.fn(),
    updateGeneralPreferences: vi.fn(),
    getAppearancePreferences: vi.fn(),
    updateAppearancePreferences: vi.fn(),
    pickBackgroundImage: vi.fn(),
    removeBackgroundImage: vi.fn(),
    pickUserPicture: vi.fn(),
    removeUserPicture: vi.fn(),
    markAllConversationsRead: vi.fn(),
    listSchedules: vi.fn(),
    createSchedule: vi.fn(),
    listScheduleRuns: vi.fn(),
    updateSchedule: vi.fn(),
    createScheduleConversation: vi.fn(),
    pauseSchedule: vi.fn(),
    resumeSchedule: vi.fn(),
    deleteSchedule: vi.fn(),
    triggerSchedule: vi.fn(),
    getAllConversationEnvs: vi.fn(),
    getAgentLayout: vi.fn(),
    setAgentLayout: vi.fn(),
    agentRailStatus: vi.fn(),
    schedulesByConversation: vi.fn(),
    listMonitors: vi.fn(),
    getConversationSystem,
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
    listDirectory: vi.fn(),
    readTextFile: vi.fn(),
    readBinaryFile: vi.fn(),
    openImageAttachment: vi.fn(),
  } satisfies Record<keyof AppBridge, unknown>;
}

describe("mcp__ tool grouping and status helpers", () => {
  it("groups mcp__ tools by server and formats display labels with toolLabel", () => {
    const groups = groupMcpTools([
      "Bash",
      "Read",
      "mcp__github__list_issues",
      "mcp__slack__post_message",
      "mcp__github__createPullRequest",
      "mcp__github__list_issues",
      "mcp__solo",
    ]);

    expect(groups).toEqual([
      {
        server: "github",
        tools: [
          { name: "mcp__github__list_issues", label: "Github: list issues" },
          { name: "mcp__github__createPullRequest", label: "Github: create Pull Request" },
        ],
      },
      {
        server: "slack",
        tools: [{ name: "mcp__slack__post_message", label: "Slack: post message" }],
      },
      {
        server: "other",
        tools: [{ name: "mcp__solo", label: "Solo" }],
      },
    ]);
  });

  it("returns an empty list when there are no mcp__ tools", () => {
    expect(groupMcpTools(["Bash", "Edit", "web_search"])).toEqual([]);
  });

  it("identifies connected/ready connector statuses", () => {
    expect(isConnectorReady("connected")).toBe(true);
    expect(isConnectorReady("Ready")).toBe(true);
    expect(isConnectorReady("error")).toBe(false);
    expect(isConnectorReady("disconnected")).toBe(false);
    expect(isConnectorReady("")).toBe(false);
  });
});

describe("conversationSystem store state", () => {
  let useAppStore: Store["useAppStore"];
  let getConversationSystem: ReturnType<
    typeof vi.fn<() => Promise<ConversationSystemSnapshot | null>>
  >;

  beforeEach(async () => {
    getConversationSystem = vi
      .fn<() => Promise<ConversationSystemSnapshot | null>>()
      .mockResolvedValue(null);
    vi.stubGlobal("window", { bridge: createBridge(getConversationSystem) });
    vi.resetModules();
    ({ useAppStore } = await import("../../src/ui/store"));
  });

  it("stores conversation.system per conversation and refreshes from the last snapshot", async () => {
    const snapA: ConversationSystemSnapshot = {
      mcp_servers: [{ name: "github", status: "connected" }],
      tools: ["Bash", "mcp__github__list_issues"],
      cwd: "/workspace",
      permission_mode: "standard",
      memfs_enabled: true,
    };
    const snapB: ConversationSystemSnapshot = {
      mcp_servers: [],
      tools: [],
      cwd: "/other",
      permission_mode: "acceptEdits",
      memfs_enabled: false,
    };

    const { handleEvent, openChat, openConnectors } = useAppStore.getState();
    handleEvent({ type: "conversation.system", conversationId: "conv-a", system: snapA });
    handleEvent({ type: "conversation.system", conversationId: "conv-b", system: snapB });

    expect(useAppStore.getState().conversationSystem["conv-a"]).toEqual(snapA);
    expect(useAppStore.getState().conversationSystem["conv-b"]).toEqual(snapB);

    openChat("conv-a");
    getConversationSystem.mockResolvedValueOnce(snapA);
    openConnectors();
    expect(useAppStore.getState().view).toBe("connectors");
    await vi.waitFor(() => {
      expect(getConversationSystem).toHaveBeenCalledWith("conv-a");
    });
    expect(useAppStore.getState().conversationSystem["conv-a"]).toEqual(snapA);
  });
});
