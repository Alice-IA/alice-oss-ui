import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AppBridge } from "../../src/ui/types";

type Store = typeof import("../../src/ui/store");

function createMinimalBridge() {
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
    loadHistory: vi.fn().mockResolvedValue({ rows: [], hasMore: false, running: false, activity: null, approvals: [] }),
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
    listDirectory: vi.fn(),
    readTextFile: vi.fn(),
    readBinaryFile: vi.fn(),
    openImageAttachment: vi.fn(),
  } satisfies Record<keyof AppBridge, unknown>;
}

describe("conversationUsage", () => {
  let useAppStore: Store["useAppStore"];
  let resolveContextWindow: Store["resolveContextWindow"];

  beforeEach(async () => {
    vi.stubGlobal("window", { bridge: createMinimalBridge() });
    vi.resetModules();
    ({ useAppStore, resolveContextWindow } = await import("../../src/ui/store"));
  });

  it("stores turn.finished usage per conversation and preserves it across switches", () => {
    const { handleEvent, openChat } = useAppStore.getState();

    handleEvent({
      type: "turn.finished",
      conversationId: "conv-a",
      usage: { contextTokens: 12_400, promptTokens: 244_000, completionTokens: 615 },
    });
    handleEvent({
      type: "turn.finished",
      conversationId: "conv-b",
      usage: { contextTokens: 3_200 },
    });

    openChat("conv-a");
    expect(useAppStore.getState().conversationUsage["conv-a"]).toEqual({
      contextTokens: 12_400,
      promptTokens: 244_000,
      completionTokens: 615,
    });

    openChat("conv-b");
    expect(useAppStore.getState().conversationUsage["conv-b"]).toEqual({
      contextTokens: 3_200,
      promptTokens: null,
      completionTokens: null,
    });

    openChat("conv-a");
    expect(useAppStore.getState().conversationUsage["conv-a"]).toEqual({
      contextTokens: 12_400,
      promptTokens: 244_000,
      completionTokens: 615,
    });
  });

  it("resolves context window with agent limit winning over model catalog, falling back to null", () => {
    expect(resolveContextWindow(1_000_000, 200_000)).toBe(1_000_000);
    expect(resolveContextWindow(null, 200_000)).toBe(200_000);
    expect(resolveContextWindow(0, 200_000)).toBe(200_000);
    expect(resolveContextWindow(null, null)).toBeNull();
  });
});
