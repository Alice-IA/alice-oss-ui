import { isValidElement, type ReactElement, type ReactNode } from "react";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppBridge, AppSettings } from "../../src/ui/types";

let appData: string;
let userData: string;

const hookState = vi.hoisted(() => ({
  states: [] as unknown[],
  refs: [] as Array<{ current: unknown }>,
  stateIndex: 0,
  refIndex: 0,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  const hooks = {
    useState: <T,>(initial: T | (() => T)) => {
      const idx = hookState.stateIndex++;
      if (!(idx in hookState.states)) {
        hookState.states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookState.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(hookState.states[idx] as T) : next;
      };
      return [hookState.states[idx] as T, setState] as const;
    },
    useRef: <T,>(initial: T) => {
      const idx = hookState.refIndex++;
      if (!(idx in hookState.refs)) {
        hookState.refs[idx] = { current: initial };
      }
      return hookState.refs[idx] as { current: T };
    },
    useEffect: () => undefined,
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useSyncExternalStore: <T,>(_subscribe: () => () => void, getSnapshot: () => T) => getSnapshot(),
  };
  const mocked = { ...actual, ...hooks };
  return { ...mocked, default: mocked };
});

vi.mock("zustand", async (importOriginal) => {
  const actual = await importOriginal<typeof import("zustand")>();
  return {
    ...actual,
    create: <T,>(initializer: import("zustand").StateCreator<T, [], []>) => {
      const store = actual.createStore<T>(initializer);
      const useBoundStore = <U = T>(selector: (state: T) => U = (s) => s as unknown as U) =>
        selector(store.getState());
      return Object.assign(useBoundStore, store);
    },
  };
});

vi.mock("@radix-ui/react-dropdown-menu", () => {
  const Pass = ({ children }: { children?: ReactNode }) => children ?? null;
  return { Root: Pass, Trigger: Pass, Portal: Pass, Content: Pass, Label: Pass, Item: Pass, Separator: () => null };
});

vi.mock("@radix-ui/react-dialog", () => {
  const Pass = ({ children }: { children?: ReactNode }) => children ?? null;
  return { Root: Pass, Portal: Pass, Overlay: () => null, Content: Pass, Title: Pass, Description: Pass };
});

vi.mock("electron", () => ({
  app: { getPath: (name: string) => (name === "appData" ? appData : userData) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value.split("").reverse().join("")),
    decryptString: (value: Buffer) => value.toString().split("").reverse().join(""),
  },
}));

function resetHooks() {
  hookState.states.length = 0;
  hookState.refs.length = 0;
  hookState.stateIndex = 0;
  hookState.refIndex = 0;
}

/** Expand app function components while preserving Radix / host elements. */
function expandTree(node: ReactNode, stopAt?: Set<unknown>): ReactNode {
  if (Array.isArray(node)) return node.map((child) => expandTree(child, stopAt));
  if (!isValidElement<Record<string, unknown>>(node)) return node;
  if (stopAt?.has(node.type)) return node;
  if (typeof node.type === "function") {
    const rendered = (node.type as (props: Record<string, unknown>) => ReactNode)(node.props);
    return expandTree(rendered, stopAt);
  }
  if ("children" in node.props) {
    return {
      ...node,
      props: {
        ...node.props,
        children: expandTree(node.props.children as ReactNode, stopAt),
      },
    };
  }
  return node;
}

function collectElements(
  node: ReactNode,
  out: ReactElement<Record<string, unknown>>[] = [],
): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return out;
  out.push(node);
  if ("children" in node.props) {
    collectElements(node.props.children as ReactNode, out);
  }
  return out;
}

function collectText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (isValidElement<{ children?: ReactNode }>(node)) return collectText(node.props.children);
  return "";
}

/** Collect every string attribute/prop and text node in a rendered tree. */
function collectStringsAndAttrs(node: ReactNode, out: string[] = []): string[] {
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (Array.isArray(node)) {
    for (const child of node) collectStringsAndAttrs(child, out);
    return out;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return out;
  for (const [key, value] of Object.entries(node.props)) {
    if (key === "children") {
      collectStringsAndAttrs(value as ReactNode, out);
    } else if (typeof value === "string" || typeof value === "number") {
      out.push(`${key}=${String(value)}`);
    }
  }
  return out;
}

function jsonResponse(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const dummySettings: AppSettings = {
  backend: "local",
  serverUrl: "",
  apiBaseUrl: "",
  hasApiKey: false,
  hasServerToken: false,
  hasComposioApiKey: false,
  permissionMode: "standard",
  agentId: null,
  lastConversationByAgent: {},
  recentCwds: [],
  defaultCwd: "/home",
};

function createTestBridge(authHandlers: {
  checkAuthSession: AppBridge["checkAuthSession"];
  authLogin: AppBridge["authLogin"];
  authLogout: AppBridge["authLogout"];
}): AppBridge {
  return {
    platform: "win32",
    onEvent: vi.fn(() => () => undefined),
    checkAuthSession: vi.fn(authHandlers.checkAuthSession),
    authLogin: vi.fn(authHandlers.authLogin),
    authLogout: vi.fn(authHandlers.authLogout),
    getSettings: vi.fn(async () => dummySettings),
    updateSettings: vi.fn(async () => dummySettings),
    getConnection: vi.fn(async () => ({
      status: "ready" as const,
      backend: "local" as const,
      detail: "This computer",
      providers: false,
    })),
    reconnect: vi.fn(),
    listAgents: vi.fn(async () => []),
    createAgent: vi.fn(),
    getAgent: vi.fn(),
    updateAgent: vi.fn(),
    deleteAgent: vi.fn(),
    getAgentAvatar: vi.fn(async () => null),
    getToolsetPreference: vi.fn(),
    updateToolsetPreference: vi.fn(),
    listAgentSecrets: vi.fn(async () => []),
    setAgentSecret: vi.fn(async () => []),
    deleteAgentSecret: vi.fn(async () => []),
    getReflectionSettings: vi.fn(async () => null),
    setReflectionSettings: vi.fn(async () => null),
    listModels: vi.fn(async () => []),
    listProviders: vi.fn(async () => []),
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
    listSkills: vi.fn(async () => []),
    deleteSkill: vi.fn(),
    listSkillCollection: vi.fn(),
    installSkillFromGitHub: vi.fn(),
    cancelSkillInstall: vi.fn(),
    getAvailableSkills: vi.fn(async () => []),
    syncDeviceStatus: vi.fn(async () => []),
    skillEnable: vi.fn(),
    skillDisable: vi.fn(),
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
    openImageAttachment: vi.fn(),
    selectDirectory: vi.fn(),
    getExecutionMode: vi.fn(async () => "local" as const),
    listComputers: vi.fn(async () => []),
    getConversationEnv: vi.fn(),
    getAllConversationEnvs: vi.fn(async () => ({})),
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
    listSavedConnections: vi.fn(async () => []),
    saveCurrentConnection: vi.fn(),
    switchSavedConnection: vi.fn(),
    deleteSavedConnection: vi.fn(),
    getRemoteAdoption: vi.fn(async () => ({ kind: "none" as const })),
    getRemoteHandover: vi.fn(async () => ({ phase: "stable" as const })),
    adoptRemoteEnv: vi.fn(),
    getRemoteAuth: vi.fn(),
    openRemoteAuthUrl: vi.fn(),
    getPinnedConversations: vi.fn(async () => []),
    togglePinnedConversation: vi.fn(async () => []),
    getConversationIcons: vi.fn(async () => ({})),
    setConversationIcon: vi.fn(async () => ({})),
    selectImages: vi.fn(),
    getReadCursors: vi.fn(async () => ({})),
    markConversationRead: vi.fn(async () => ({})),
    markAllConversationsRead: vi.fn(async () => ({})),
    getOsNotifications: vi.fn(async () => true),
    setOsNotifications: vi.fn(async () => true),
    getGeneralPreferences: vi.fn(),
    updateGeneralPreferences: vi.fn(),
    getAppearancePreferences: vi.fn(),
    updateAppearancePreferences: vi.fn(),
    pickBackgroundImage: vi.fn(),
    removeBackgroundImage: vi.fn(),
    pickUserPicture: vi.fn(),
    removeUserPicture: vi.fn(),
    listSchedules: vi.fn(async () => []),
    createSchedule: vi.fn(),
    listScheduleRuns: vi.fn(),
    updateSchedule: vi.fn(),
    createScheduleConversation: vi.fn(),
    schedulesByConversation: vi.fn(async () => ({})),
    pauseSchedule: vi.fn(),
    resumeSchedule: vi.fn(),
    deleteSchedule: vi.fn(),
    triggerSchedule: vi.fn(),
    getAgentLayout: vi.fn(async () => ({ order: [], pinned: [] })),
    setAgentLayout: vi.fn(async () => ({ order: [], pinned: [] })),
    agentRailStatus: vi.fn(),
    listMonitors: vi.fn(async () => []),
    getConversationSystem: vi.fn(async () => null),
    testComposioConnection: vi.fn(),
    listComposioToolkits: vi.fn(),
    listComposioConnectedAccounts: vi.fn(),
    getComposioSessionState: vi.fn(),
    toggleComposioToolkit: vi.fn(),
    setComposioMasterEnabled: vi.fn(),
    connectComposioToolkit: vi.fn(),
    cancelComposioConnect: vi.fn(),
    attachComposioToAgent: vi.fn(),
    listAgentMcpServers: vi.fn(async () => []),
    addCustomMcpServer: vi.fn(),
    listDirectory: vi.fn(),
    readTextFile: vi.fn(),
    readBinaryFile: vi.fn(),
  } as unknown as AppBridge;
}

let settings: typeof import("../../src/electron/libs/settings");
let auth: typeof import("../../src/electron/libs/auth");
let useAppStore: (typeof import("../../src/ui/store"))["useAppStore"];
let Sidebar: (typeof import("../../src/ui/components/Sidebar"))["Sidebar"];
let SettingsView: (typeof import("../../src/ui/components/SettingsView"))["SettingsView"];
let UserAvatar: (typeof import("../../src/ui/components/AgentAvatar"))["UserAvatar"];
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(async () => {
  appData = mkdtempSync(join(tmpdir(), "alice-sidebar-account-"));
  userData = join(appData, "Alice Desktop");
  vi.stubEnv("ALICE_AUTH_API_URL", "https://auth.alice.test");
  vi.resetModules();
  resetHooks();

  settings = await import("../../src/electron/libs/settings");
  auth = await import("../../src/electron/libs/auth");
  auth.setAuthRuntimeHooks({
    onAuthenticated: vi.fn(),
    onUnauthenticated: vi.fn(async () => undefined),
  });

  fetchMock = vi.fn<typeof fetch>();
  const bridge = createTestBridge({
    checkAuthSession: () => auth.checkAuthSession({ fetchImpl: fetchMock }),
    authLogin: (input) => auth.authLogin(input, { fetchImpl: fetchMock }),
    authLogout: () => auth.authLogout({ fetchImpl: fetchMock }),
  });

  vi.stubGlobal("window", {
    bridge,
    localStorage: {
      getItem: () => null,
      setItem: () => undefined,
    },
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
  });

  ({ useAppStore } = await import("../../src/ui/store"));
  ({ Sidebar } = await import("../../src/ui/components/Sidebar"));
  ({ SettingsView } = await import("../../src/ui/components/SettingsView"));
  ({ UserAvatar } = await import("../../src/ui/components/AgentAvatar"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(appData, { recursive: true, force: true });
});

describe("sidebar account footer", () => {
  it("1 & 2. displays the exact authEmail with ellipsis/title and renders the shared UserAvatar component", () => {
    const email = "maria.gonzalez.longaddress@empresa-ejemplo.com";
    useAppStore.setState({ authStatus: "authenticated", authEmail: email });

    // Inspect unexpanded tree to confirm the exact UserAvatar component is rendered.
    resetHooks();
    const shallowTree = Sidebar();
    const userAvatarEl = collectElements(shallowTree).find((el) => el.type === UserAvatar);
    expect(userAvatarEl).toBeDefined();
    expect(userAvatarEl!.props.fallbackName).toBe("maria.gonzalez.longaddress");

    // Inspect expanded tree for exact email text, truncation class, title, and aria-label.
    resetHooks();
    const expanded = expandTree(Sidebar());
    const buttons = collectElements(expanded).filter((el) => el.type === "button");
    const accountBtn = buttons.find(
      (btn) => typeof btn.props["aria-label"] === "string" && btn.props["aria-label"].includes(email),
    );
    expect(accountBtn).toBeDefined();
    expect(accountBtn!.props.title).toBe(email);
    expect(String(accountBtn!.props.className)).toContain("min-w-0");
    expect(String(accountBtn!.props.className)).toContain("flex-1");

    const emailSpan = collectElements(accountBtn).find(
      (el) => el.type === "span" && collectText(el) === email,
    );
    expect(emailSpan).toBeDefined();
    expect(String(emailSpan!.props.className)).toContain("truncate");
    expect(emailSpan!.props.title).toBe(email);
  });

  it("falls back to 'Cuenta' cleanly when authEmail is empty", () => {
    useAppStore.setState({ authStatus: "authenticated", authEmail: "" });

    resetHooks();
    const expanded = expandTree(Sidebar());
    const accountBtn = collectElements(expanded).find(
      (el) => el.type === "button" && el.props["aria-label"] === "Cuenta",
    );
    expect(accountBtn).toBeDefined();
    expect(collectText(accountBtn)).toContain("Cuenta");
    expect(accountBtn!.props.title).toBe("Cuenta");
  });

  it("3. derives UserAvatar initial from email when userName is unset, while keeping default 'Y' elsewhere", () => {
    useAppStore.setState({
      authStatus: "authenticated",
      authEmail: "carlos@alice.ai",
      appearancePreferences: {
        ...useAppStore.getState().appearancePreferences,
        userPictureUrl: null,
        userName: null,
      },
    });

    // In sidebar footer: initial comes from "carlos" -> "C", not "Y".
    resetHooks();
    const sidebarTree = expandTree(Sidebar());
    const sidebarAvatar = collectElements(sidebarTree).find(
      (el) => el.type === "span" && el.props["aria-label"] === "You",
    );
    expect(sidebarAvatar).toBeDefined();
    expect(collectText(sidebarAvatar)).toBe("C");

    // Elsewhere (e.g. Transcript calling <UserAvatar /> with no fallbackName): keeps "Y".
    resetHooks();
    const defaultAvatar = expandTree(UserAvatar({}));
    expect(collectText(defaultAvatar)).toBe("Y");

    // When userPictureUrl is set, UserAvatar renders the user image.
    useAppStore.setState({
      appearancePreferences: {
        ...useAppStore.getState().appearancePreferences,
        userPictureUrl: "data:image/png;base64,AAAA",
      },
    });
    resetHooks();
    const withPic = expandTree(Sidebar());
    const img = collectElements(withPic).find(
      (el) => el.type === "img" && el.props.src === "data:image/png;base64,AAAA",
    );
    expect(img).toBeDefined();
  });

  it("4. clicking the account block opens Settings", () => {
    useAppStore.setState({ authStatus: "authenticated", authEmail: "ana@alice.ai", view: "chat" });

    resetHooks();
    const expanded = expandTree(Sidebar());
    const accountBtn = collectElements(expanded).find(
      (el) =>
        el.type === "button" &&
        typeof el.props["aria-label"] === "string" &&
        el.props["aria-label"].includes("ana@alice.ai"),
    );
    expect(accountBtn).toBeDefined();

    (accountBtn!.props.onClick as () => void)();
    expect(useAppStore.getState().view).toBe("settings");
    expect(useAppStore.getState().settingsTab).toBe("general");
  });

  it("5. removes Sign out from the sidebar while keeping it in Settings -> General", () => {
    useAppStore.setState({
      authStatus: "authenticated",
      authEmail: "ana@alice.ai",
      settingsTab: "general",
    });

    resetHooks();
    const sidebarTree = expandTree(Sidebar());
    const sidebarButtons = collectElements(sidebarTree).filter((el) => el.type === "button");
    const sidebarSignOut = sidebarButtons.find((btn) => {
      const text = collectText(btn).toLowerCase();
      const aria = String(btn.props["aria-label"] ?? "").toLowerCase();
      const title = String(btn.props.title ?? "").toLowerCase();
      return text.includes("sign out") || aria.includes("sign out") || title.includes("sign out");
    });
    expect(sidebarSignOut).toBeUndefined();

    // Settings gear button still sits beside the account block.
    const settingsBtn = sidebarButtons.find((btn) => btn.props["aria-label"] === "Settings");
    expect(settingsBtn).toBeDefined();

    // Sign out still exists in Settings -> General.
    resetHooks();
    const settingsTree = expandTree(SettingsView());
    const settingsButtons = collectElements(settingsTree).filter((el) => el.type === "button");
    const settingsSignOut = settingsButtons.find((btn) =>
      collectText(btn).toLowerCase().includes("sign out"),
    );
    expect(settingsSignOut).toBeDefined();
  });

  it("6. never exposes the accessToken in DOM text or any element attribute", async () => {
    const SECRET_TOKEN = "eyJhbGciOiJIUzI1NiJ9.sidebar_secret_token.signature";
    settings.setAuthSession({ accessToken: SECRET_TOKEN, email: "elena@alice.ai" });
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { user: { id: "u-1", email: "elena@alice.ai" } }),
    );

    await useAppStore.getState().checkAuthSession();
    expect(useAppStore.getState().authStatus).toBe("authenticated");

    resetHooks();
    const expanded = expandTree(Sidebar());
    const allStrings = collectStringsAndAttrs(expanded).join("\n");
    expect(allStrings).toContain("elena@alice.ai");
    expect(allStrings).not.toContain(SECRET_TOKEN);
    expect(allStrings).not.toContain("sidebar_secret_token");
  });
});
