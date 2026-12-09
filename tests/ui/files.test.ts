import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  classifyFilePath,
  imageMimeType,
  isImageFile,
  isKnownBinaryFile,
  joinChildPath,
} from "../../src/ui/lib/files";
import type { AppBridge, AppSettings } from "../../src/ui/types";

describe("image-extension detection and file classification", () => {
  it("detects supported image extensions case-insensitively", () => {
    expect(isImageFile("/workspace/a.png")).toBe(true);
    expect(isImageFile("/workspace/a.JPG")).toBe(true);
    expect(isImageFile("/workspace/a.jpeg")).toBe(true);
    expect(isImageFile("/workspace/a.gif")).toBe(true);
    expect(isImageFile("/workspace/a.webp")).toBe(true);
    expect(isImageFile("/workspace/icon.SVG")).toBe(true);

    expect(imageMimeType("/workspace/icon.svg")).toBe("image/svg+xml");
    expect(imageMimeType("/workspace/photo.jpg")).toBe("image/jpeg");
    expect(imageMimeType("/workspace/photo.jpeg")).toBe("image/jpeg");
    expect(imageMimeType("/workspace/photo.png")).toBe("image/png");
  });

  it("chooses image, binary, or text based on basename extension only", () => {
    expect(classifyFilePath("/workspace/assets/banner.webp")).toBe("image");
    expect(classifyFilePath("/workspace/folder.png/notes.md")).toBe("text");
    expect(classifyFilePath("/workspace/README")).toBe("text");
    expect(classifyFilePath("/workspace/.gitignore")).toBe("text");
    expect(classifyFilePath("/workspace/archive.zip")).toBe("binary");
    expect(classifyFilePath("/workspace/report.PDF")).toBe("binary");
    expect(isKnownBinaryFile("/workspace/module.wasm")).toBe(true);
  });

  it("joins child paths using the parent's separator", () => {
    expect(joinChildPath("/workspace", "src")).toBe("/workspace/src");
    expect(joinChildPath("/workspace/", ".git")).toBe("/workspace/.git");
    expect(joinChildPath("/", "etc")).toBe("/etc");
    expect(joinChildPath("C:\\repo", "src")).toBe("C:\\repo\\src");
    expect(joinChildPath("C:\\", "Users")).toBe("C:\\Users");
  });
});

describe("files store actions", () => {
  const settings: AppSettings = {
    backend: "remote",
    serverUrl: "ws://192.168.68.71:4500",
    apiBaseUrl: "",
    hasApiKey: false,
    hasServerToken: false,
    hasComposioApiKey: false,
    permissionMode: "standard",
    agentId: "agent-1",
    lastConversationByAgent: {},
    recentCwds: ["/workspace"],
    defaultCwd: "/home",
  };

  let bridge: {
    listDirectory: ReturnType<typeof vi.fn>;
    readTextFile: ReturnType<typeof vi.fn>;
    readBinaryFile: ReturnType<typeof vi.fn>;
  };

  beforeEach(async () => {
    bridge = {
      listDirectory: vi.fn(),
      readTextFile: vi.fn(),
      readBinaryFile: vi.fn(),
    };
    const fullBridge = {
      platform: "darwin",
      onEvent: vi.fn(() => () => undefined),
      checkAuthSession: vi.fn(async () => ({ status: "authenticated" as const, email: "user@example.com" })),
      authLogin: vi.fn(async () => ({ ok: true as const, email: "user@example.com" })),
      authLogout: vi.fn(async () => undefined),
      getSettings: vi.fn(async () => settings),
      updateSettings: vi.fn(async () => settings),
      getConnection: vi.fn(),
      reconnect: vi.fn(),
      listAgents: vi.fn(async () => []),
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
      listModels: vi.fn(async () => []),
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
      listSkills: vi.fn(async () => []),
      deleteSkill: vi.fn(),
      listSkillCollection: vi.fn(async () => ({ items: [], error: null })),
      installSkillFromGitHub: vi.fn(),
      cancelSkillInstall: vi.fn(),
      getAvailableSkills: vi.fn(async () => []),
      syncDeviceStatus: vi.fn(async () => []),
      skillEnable: vi.fn(),
      skillDisable: vi.fn(),
      listDirectory: bridge.listDirectory,
      readTextFile: bridge.readTextFile,
      readBinaryFile: bridge.readBinaryFile,
      listConversations: vi.fn(async () => []),
      listConversationsFirstPage: vi.fn(async () => []),
      listArchivedConversations: vi.fn(async () => []),
      loadHistory: vi.fn(),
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
      getAllConversationEnvs: vi.fn(),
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
      markConversationRead: vi.fn(),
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
      openImageAttachment: vi.fn(),
    } satisfies Record<keyof AppBridge, unknown>;
    vi.stubGlobal("window", { bridge: fullBridge });
    vi.resetModules();
  });

  it("lazily loads folders, paginates with offset, selects text vs image vs binary, and refreshes", async () => {
    const { useAppStore } = await import("../../src/ui/store");
    useAppStore.setState({ settings });

    bridge.listDirectory.mockResolvedValueOnce({
      path: "/workspace",
      folders: [".git", "src"],
      files: ["README.md"],
      hasMore: true,
      total: 4,
      success: true,
    });

    useAppStore.getState().openFiles();
    expect(useAppStore.getState().view).toBe("files");
    await vi.waitFor(() => {
      expect(useAppStore.getState().filesByRoot["/workspace"]?.children["/workspace"]?.loading).toBe(false);
    });
    expect(bridge.listDirectory).toHaveBeenCalledTimes(1);
    expect(bridge.listDirectory).toHaveBeenCalledWith("/workspace", {
      includeFiles: true,
      limit: 200,
      offset: 0,
    });

    bridge.listDirectory.mockResolvedValueOnce({
      path: "/workspace",
      folders: [],
      files: ["logo.png"],
      hasMore: false,
      total: 4,
      success: true,
    });
    await useAppStore.getState().loadMoreFolder("/workspace", "/workspace");
    expect(bridge.listDirectory).toHaveBeenLastCalledWith("/workspace", {
      includeFiles: true,
      limit: 200,
      offset: 3,
    });
    expect(useAppStore.getState().filesByRoot["/workspace"]?.children["/workspace"]?.files).toEqual([
      "README.md",
      "logo.png",
    ]);

    bridge.listDirectory.mockResolvedValueOnce({
      path: "/workspace/src",
      folders: [],
      files: ["index.ts"],
      hasMore: false,
      success: true,
    });
    await useAppStore.getState().toggleFolder("/workspace", "/workspace/src");
    expect(useAppStore.getState().filesByRoot["/workspace"]?.expanded["/workspace/src"]).toBe(true);
    expect(useAppStore.getState().filesByRoot["/workspace"]?.children["/workspace/src"]?.files).toEqual([
      "index.ts",
    ]);

    bridge.readTextFile.mockResolvedValueOnce("# Hello");
    await useAppStore.getState().selectFile("/workspace", "/workspace/README.md");
    expect(useAppStore.getState().filesByRoot["/workspace"]).toMatchObject({
      selectedFile: "/workspace/README.md",
      fileKind: "text",
      fileContent: "# Hello",
      fileError: null,
    });

    bridge.readBinaryFile.mockResolvedValueOnce("AAAA");
    await useAppStore.getState().selectFile("/workspace", "/workspace/logo.png");
    expect(useAppStore.getState().filesByRoot["/workspace"]).toMatchObject({
      selectedFile: "/workspace/logo.png",
      fileKind: "image",
      fileContent: "data:image/png;base64,AAAA",
      fileError: null,
    });

    await useAppStore.getState().selectFile("/workspace", "/workspace/archive.zip");
    expect(bridge.readTextFile).toHaveBeenCalledTimes(1);
    expect(useAppStore.getState().filesByRoot["/workspace"]).toMatchObject({
      selectedFile: "/workspace/archive.zip",
      fileKind: "binary",
      fileContent: null,
      fileError: null,
    });

    bridge.listDirectory.mockResolvedValue({
      path: "/workspace",
      folders: ["src"],
      files: ["README.md"],
      hasMore: false,
      success: true,
    });
    await useAppStore.getState().refreshFiles("/workspace");
    expect(bridge.listDirectory).toHaveBeenCalledWith("/workspace", {
      includeFiles: true,
      limit: 200,
      offset: 0,
    });
  });
});
