import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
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

const chatViewRenderSpy = vi.fn(() => createElement("div", { "data-testid": "chat-view" }, "Chat"));
const sidebarRenderSpy = vi.fn(() => createElement("aside", { "data-testid": "sidebar" }, "Sidebar"));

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

vi.mock("electron", () => ({
  app: { getPath: (name: string) => (name === "appData" ? appData : userData) },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => Buffer.from(value.split("").reverse().join("")),
    decryptString: (value: Buffer) => value.toString().split("").reverse().join(""),
  },
}));

vi.mock("../../src/ui/components/ChatView", () => ({
  ChatView: () => chatViewRenderSpy(),
}));

vi.mock("../../src/ui/components/Sidebar", () => ({
  Sidebar: () => sidebarRenderSpy(),
}));

vi.mock("../../src/ui/components/NewAgentDialog", () => ({
  NewAgentDialog: () => null,
}));

vi.mock("../../src/ui/components/AuthBanner", () => ({
  AuthBanner: () => null,
}));

function resetHooks() {
  hookState.states.length = 0;
  hookState.refs.length = 0;
  hookState.stateIndex = 0;
  hookState.refIndex = 0;
}

function beginRender() {
  hookState.stateIndex = 0;
  hookState.refIndex = 0;
}

/** Recursively expand function components so we can inspect rendered elements and text. */
function expandTree(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map(expandTree);
  if (!isValidElement<Record<string, unknown>>(node)) return node;
  if (typeof node.type === "function") {
    const rendered = (node.type as (props: Record<string, unknown>) => ReactNode)(node.props);
    return expandTree(rendered);
  }
  if ("children" in node.props) {
    return {
      ...node,
      props: {
        ...node.props,
        children: expandTree(node.props.children as ReactNode),
      },
    };
  }
  return node;
}

function collectText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (isValidElement<{ children?: ReactNode }>(node)) return collectText(node.props.children);
  return "";
}

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  if (predicate(node)) return node;
  return findElement(node.props.children as ReactNode, predicate);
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
let App: (typeof import("../../src/ui/App"))["default"];
let LoginView: (typeof import("../../src/ui/components/LoginView"))["LoginView"];
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let onAuthenticatedSpy: ReturnType<typeof vi.fn<() => void>>;
let onUnauthenticatedSpy: ReturnType<typeof vi.fn<() => Promise<void>>>;

function renderApp() {
  resetHooks();
  return expandTree(App());
}

async function setupHarness() {
  vi.resetModules();
  resetHooks();
  chatViewRenderSpy.mockClear();
  sidebarRenderSpy.mockClear();

  settings = await import("../../src/electron/libs/settings");
  auth = await import("../../src/electron/libs/auth");
  onAuthenticatedSpy = vi.fn<() => void>();
  onUnauthenticatedSpy = vi.fn<() => Promise<void>>(async () => undefined);
  auth.setAuthRuntimeHooks({
    onAuthenticated: onAuthenticatedSpy,
    onUnauthenticated: onUnauthenticatedSpy,
  });

  fetchMock = vi.fn<typeof fetch>();
  const bridge = createTestBridge({
    checkAuthSession: () => auth.checkAuthSession({ fetchImpl: fetchMock }),
    authLogin: (input) => auth.authLogin(input, { fetchImpl: fetchMock }),
    authLogout: () => auth.authLogout({ fetchImpl: fetchMock }),
  });

  vi.stubGlobal("window", {
    bridge,
    location: { search: "" },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  });

  ({ useAppStore } = await import("../../src/ui/store"));
  ({ default: App } = await import("../../src/ui/App"));
  ({ LoginView } = await import("../../src/ui/components/LoginView"));
}

beforeEach(async () => {
  appData = mkdtempSync(join(tmpdir(), "alice-ui-auth-"));
  userData = join(appData, "Alice Desktop");
  vi.stubEnv("ALICE_AUTH_API_URL", "https://auth.alice.test");
  await setupHarness();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(appData, { recursive: true, force: true });
});

describe("auth entry guard and login flow (end-to-end store + App + main auth)", () => {
  it("shows minimal checking screen before verification resolves (no login flicker, no chat)", () => {
    expect(useAppStore.getState().authStatus).toBe("checking");
    const tree = renderApp();
    const text = collectText(tree);
    expect(text).toContain("Checking session");
    expect(text).not.toContain("Sign in to Alice");
    expect(chatViewRenderSpy).not.toHaveBeenCalled();
  });

  it("1. without token -> renders login and does NOT mount chat or start agent runtime", async () => {
    await useAppStore.getState().checkAuthSession();

    expect(useAppStore.getState().authStatus).toBe("unauthenticated");
    const tree = renderApp();
    const text = collectText(tree);
    expect(text).toContain("Sign in to Alice");
    expect(findElement(tree, (el) => el.type === "input" && el.props.type === "email")).toBeDefined();
    expect(findElement(tree, (el) => el.type === "input" && el.props.type === "password")).toBeDefined();
    expect(chatViewRenderSpy).not.toHaveBeenCalled();
    expect(sidebarRenderSpy).not.toHaveBeenCalled();
    expect(onAuthenticatedSpy).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("2. with valid token -> auth/me 200 -> mounts chat and never exposes token to state or DOM", async () => {
    settings.setAuthSession({ accessToken: "tok_valid_abc", email: "user@alice.ai" });
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { user: { id: "u-1", email: "user@alice.ai" } }),
    );

    await useAppStore.getState().checkAuthSession();

    expect(useAppStore.getState().authStatus).toBe("authenticated");
    expect(useAppStore.getState().authEmail).toBe("user@alice.ai");
    expect(onAuthenticatedSpy).toHaveBeenCalledOnce();

    const tree = renderApp();
    expect(chatViewRenderSpy).toHaveBeenCalledOnce();
    expect(sidebarRenderSpy).toHaveBeenCalledOnce();
    expect(findElement(tree, (el) => el.props["data-testid"] === "chat-view")).toBeDefined();
    expect(collectText(tree)).not.toContain("Sign in to Alice");
    expect(collectText(tree)).not.toContain("tok_valid_abc");

    const serializedStore = JSON.stringify(useAppStore.getState());
    expect(serializedStore).not.toContain("tok_valid_abc");
  });

  it("3. with invalid token -> auth/me 401 -> renders login and deletes stored token", async () => {
    settings.setAuthSession({ accessToken: "tok_invalid_xyz", email: "user@alice.ai" });
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, { error: { code: "UNAUTHORIZED", message: "expired" } }),
    );

    await useAppStore.getState().checkAuthSession();

    expect(useAppStore.getState().authStatus).toBe("unauthenticated");
    expect(settings.getAuthSession()).toBeNull();
    expect(onAuthenticatedSpy).not.toHaveBeenCalled();
    expect(onUnauthenticatedSpy).toHaveBeenCalledOnce();

    const tree = renderApp();
    expect(collectText(tree)).toContain("Sign in to Alice");
    expect(chatViewRenderSpy).not.toHaveBeenCalled();
  });

  it("4. network error on auth/me -> offers retry and does NOT delete the token", async () => {
    settings.setAuthSession({ accessToken: "tok_keep_offline", email: "user@alice.ai" });
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));

    await useAppStore.getState().checkAuthSession();

    expect(useAppStore.getState().authStatus).toBe("network_error");
    expect(settings.getAuthSession()).toEqual({
      accessToken: "tok_keep_offline",
      email: "user@alice.ai",
    });

    const tree = renderApp();
    const text = collectText(tree);
    expect(text).toContain("Retry");
    expect(text).not.toContain("tok_keep_offline");
    expect(chatViewRenderSpy).not.toHaveBeenCalled();

    const retryButton = findElement(
      tree,
      (el) => el.type === "button" && collectText(el).includes("Retry"),
    );
    expect(retryButton).toBeDefined();

    // Clicking Retry succeeds when network returns.
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { user: { id: "u-1", email: "user@alice.ai" } }),
    );
    (retryButton!.props.onClick as () => void)();
    await new Promise((r) => setTimeout(r, 0));

    expect(useAppStore.getState().authStatus).toBe("authenticated");
    const recoveredTree = renderApp();
    expect(findElement(recoveredTree, (el) => el.props["data-testid"] === "chat-view")).toBeDefined();
  });

  it("5. login 401 -> readable message, nothing saved, stays on login without mounting chat", async () => {
    await useAppStore.getState().checkAuthSession();
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, { error: { code: "BAD_CREDS", message: "raw json detail" } }),
    );

    const res = await useAppStore.getState().login("user@alice.ai", "bad-secret-pw");

    expect(res).toEqual({ ok: false, message: "Invalid email or password." });
    expect(useAppStore.getState().authStatus).toBe("unauthenticated");
    expect(settings.getAuthSession()).toBeNull();
    expect(chatViewRenderSpy).not.toHaveBeenCalled();
    expect(collectText(renderApp())).toContain("Sign in to Alice");
  });

  it("6. login 200 -> token persisted and enters chat without window reload", async () => {
    await useAppStore.getState().checkAuthSession();
    expect(collectText(renderApp())).toContain("Sign in to Alice");

    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        accessToken: "tok_fresh_login_888",
        user: { id: "u-9", email: "alice@example.com" },
      }),
    );

    const res = await useAppStore.getState().login("alice@example.com", "ValidPass!2026");

    expect(res).toEqual({ ok: true });
    expect(useAppStore.getState().authStatus).toBe("authenticated");
    expect(useAppStore.getState().authEmail).toBe("alice@example.com");
    expect(settings.getAuthSession()).toEqual({
      accessToken: "tok_fresh_login_888",
      email: "alice@example.com",
    });

    const tree = renderApp();
    expect(chatViewRenderSpy).toHaveBeenCalledOnce();
    expect(findElement(tree, (el) => el.props["data-testid"] === "chat-view")).toBeDefined();
    expect(collectText(tree)).not.toContain("tok_fresh_login_888");
    expect(collectText(tree)).not.toContain("ValidPass!2026");
  });

  it("7. password never appears in Zustand state, React component state, persisted file, or console logs", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const SECRET_PASSWORD = "UltraSecret!Password#987654";

    resetHooks();
    beginRender();
    let tree = LoginView();
    const emailInput = findElement(tree, (el) => el.type === "input" && el.props.type === "email");
    const passwordInput = findElement(
      tree,
      (el) => el.type === "input" && el.props.type === "password",
    );
    expect(emailInput).toBeDefined();
    expect(passwordInput).toBeDefined();

    // Simulate user typing email and password
    (emailInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: "alice@example.com" },
    });
    const passwordRef = passwordInput!.props.ref as { current: { value: string } | null };
    passwordRef.current = { value: SECRET_PASSWORD };
    (passwordInput!.props.onChange as (e: { target: { value: string } }) => void)({
      target: { value: SECRET_PASSWORD },
    });

    // Verify password is NOT stored in any React useState slot
    expect(JSON.stringify(hookState.states)).not.toContain(SECRET_PASSWORD);

    // Submit -> 401 failure first, verify aria-busy + disabled button while submitting
    let resolveLogin!: (res: Response) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolveLogin = resolve;
        }),
    );

    beginRender();
    tree = LoginView();
    const form = findElement(tree, (el) => el.type === "form");
    expect(form).toBeDefined();

    const preventDefault = vi.fn();
    (form!.props.onSubmit as (e: { preventDefault: () => void }) => void)({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();

    beginRender();
    const busyTree = LoginView();
    const busyForm = findElement(busyTree, (el) => el.type === "form");
    const busyBtn = findElement(busyTree, (el) => el.type === "button" && el.props.type === "submit");
    expect(busyForm!.props["aria-busy"]).toBe(true);
    expect(busyBtn!.props["aria-busy"]).toBe(true);
    expect(busyBtn!.props.disabled).toBe(true);
    expect(collectText(busyBtn)).toContain("Signing in");

    resolveLogin(jsonResponse(401, { error: { code: "INVALID", message: "denied" } }));
    await new Promise((r) => setTimeout(r, 0));

    // After 401: readable error shown, password still absent from React & Zustand state
    beginRender();
    const errTree = LoginView();
    expect(collectText(errTree)).toContain("Invalid email or password.");
    expect(JSON.stringify(hookState.states)).not.toContain(SECRET_PASSWORD);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(SECRET_PASSWORD);

    // Submit -> 200 success: clears password input ref, persists token, never leaks password
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, {
        accessToken: "tok_clean_login_999",
        user: { id: "u-7", email: "alice@example.com" },
      }),
    );

    beginRender();
    tree = LoginView();
    const retryForm = findElement(tree, (el) => el.type === "form");
    (retryForm!.props.onSubmit as (e: { preventDefault: () => void }) => void)({
      preventDefault: vi.fn(),
    });
    await new Promise((r) => setTimeout(r, 0));

    // DOM input cleared after successful sign-in
    expect(passwordRef.current?.value).toBe("");
    // Absent from React hook state, Zustand store, settings.json, and all console calls
    expect(JSON.stringify(hookState.states)).not.toContain(SECRET_PASSWORD);
    expect(JSON.stringify(useAppStore.getState())).not.toContain(SECRET_PASSWORD);
    expect(readFileSync(join(userData, "settings.json"), "utf8")).not.toContain(SECRET_PASSWORD);

    const allLogs = [
      ...logSpy.mock.calls.flat(),
      ...warnSpy.mock.calls.flat(),
      ...errorSpy.mock.calls.flat(),
    ].join(" ");
    expect(allLogs).not.toContain(SECRET_PASSWORD);
    expect(allLogs).not.toContain("tok_clean_login_999");
  });

  it("logout clears session, disconnects runtime, does not block on network error, and returns to login", async () => {
    settings.setAuthSession({ accessToken: "tok_logout_ui", email: "alice@example.com" });
    fetchMock.mockResolvedValueOnce(
      jsonResponse(200, { user: { id: "u-1", email: "alice@example.com" } }),
    );
    await useAppStore.getState().checkAuthSession();
    expect(useAppStore.getState().authStatus).toBe("authenticated");

    fetchMock.mockRejectedValueOnce(new TypeError("offline"));
    await useAppStore.getState().logout();

    expect(useAppStore.getState().authStatus).toBe("unauthenticated");
    expect(useAppStore.getState().authEmail).toBeNull();
    expect(settings.getAuthSession()).toBeNull();
    expect(onUnauthenticatedSpy).toHaveBeenCalledOnce();
    expect(collectText(renderApp())).toContain("Sign in to Alice");
  });
});
