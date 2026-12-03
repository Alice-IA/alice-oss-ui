import { describe, expect, it, vi } from "vitest";
import type { ConnectionConfig } from "../../src/electron/libs/settings";
import type { ExecutionMode } from "../../src/electron/types";

vi.mock("electron", () => ({
  app: { getPath: () => "" },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (v: string) => Buffer.from(v),
    decryptString: (v: Buffer) => v.toString(),
  },
  nativeImage: {
    createFromPath: vi.fn(),
    createFromBuffer: vi.fn(),
  },
}));

const {
  buildAgentUpdatePayload,
  captureSystemInit,
  extractSystemInit,
  getConversationSystem,
  parseContextWindowLimit,
  remoteEnvControlUrl,
  selectConnectionTarget,
  selectControlTarget,
  updateAgentWithClient,
} = await import("../../src/electron/libs/runtime");

describe("selectConnectionTarget", () => {
  const remoteConfig: ConnectionConfig = {
    backend: "remote",
    serverUrl: "ws://192.168.68.71:4500",
    serverToken: "secret-token",
    apiKey: "",
    apiBaseUrl: "",
  };

  it.each<ExecutionMode>(["local", "remote-env", "cloud-only"])(
    "selects remote target regardless of executionMode=%s",
    (mode) => {
      expect(selectConnectionTarget(remoteConfig, mode)).toEqual({
        kind: "remote",
        serverUrl: "ws://192.168.68.71:4500",
        serverToken: "secret-token",
        detail: "ws://192.168.68.71:4500",
      });
    },
  );

  it("selects cloud targets and explicit fallback labels when backend is not remote", () => {
    const cloudConfig: ConnectionConfig = {
      backend: "cloud",
      serverUrl: "",
      serverToken: "",
      apiKey: "sk-let-1",
      apiBaseUrl: "",
    };
    const localConfig: ConnectionConfig = {
      backend: "local",
      serverUrl: "",
      serverToken: "",
      apiKey: "",
      apiBaseUrl: "",
    };

    expect(selectConnectionTarget(cloudConfig, "local")).toMatchObject({
      kind: "app-server",
      harnessBackend: "api",
      detail: "Letta Cloud",
    });
    expect(selectConnectionTarget(cloudConfig, "remote-env")).toMatchObject({
      kind: "remote-env",
      detail: "Letta Cloud (via this machine's remote registration)",
    });
    expect(selectConnectionTarget(cloudConfig, "cloud-only")).toMatchObject({
      kind: "cloud-only",
      detail: "Letta Cloud (cloud-only)",
    });
    expect(selectConnectionTarget(localConfig, "local")).toMatchObject({
      kind: "app-server",
      harnessBackend: "local",
      detail: "This computer",
    });
    expect(selectConnectionTarget(localConfig, "cloud-only")).toMatchObject({
      kind: "cloud-only",
      detail: "Letta Cloud (cloud-only fallback)",
    });
  });
});

describe("selectControlTarget", () => {
  it("resolves control target per connection target kind", () => {
    expect(
      selectControlTarget(
        {
          kind: "app-server",
          harnessBackend: "local",
          apiKey: "",
          apiBaseUrl: "",
          detail: "This computer",
        },
        { url: "ws://127.0.0.1:41234" },
      ),
    ).toEqual({ url: "ws://127.0.0.1:41234" });

    expect(
      selectControlTarget(
        {
          kind: "remote",
          serverUrl: "ws://192.168.68.71:4500",
          serverToken: "secret-token",
          detail: "ws://192.168.68.71:4500",
        },
        null,
      ),
    ).toEqual({ url: "ws://192.168.68.71:4500", authToken: "secret-token" });

    expect(
      selectControlTarget(
        {
          kind: "cloud-only",
          apiKey: "sk-let-1",
          apiBaseUrl: "",
          detail: "Letta Cloud (cloud-only)",
        },
        null,
      ),
    ).toBeNull();

    expect(
      selectControlTarget(
        {
          kind: "remote-env",
          apiKey: "sk-let-1",
          apiBaseUrl: "",
          detail: "Letta Cloud (via this machine's remote registration)",
        },
        null,
        { kind: "none" },
      ),
    ).toBeNull();

    const expectedUrl = remoteEnvControlUrl("conn-123", "", "sk-let-1");
    expect(expectedUrl).toBe(
      "wss://api.letta.com/v1/environments/conn-123/status/ws?conversationId=default&channel=stream&token=sk-let-1",
    );

    expect(
      selectControlTarget(
        {
          kind: "remote-env",
          apiKey: "sk-let-1",
          apiBaseUrl: "",
          detail: "Letta Cloud (via this machine's remote registration)",
        },
        null,
        { kind: "adopted", connectionId: "conn-123" },
      ),
    ).toEqual({ url: expectedUrl });

    expect(
      selectControlTarget(
        {
          kind: "remote-env",
          apiKey: "sk-let-1",
          apiBaseUrl: "https://custom.letta.example",
          detail: "Letta Cloud (via this machine's remote registration)",
        },
        null,
        { kind: "owned", connectionId: "conn-456" },
      ),
    ).toEqual({
      url: "wss://custom.letta.example/v1/environments/conn-456/status/ws?conversationId=default&channel=stream&token=sk-let-1",
    });
  });
});

describe("system/init detection", () => {
  it("extracts mcp_servers, tool names, cwd, permission_mode, and memfs_enabled from system/init", () => {
    const snapshot = extractSystemInit({
      type: "system",
      subtype: "init",
      session_id: "sess-1",
      agent_id: "agent-1",
      conversation_id: "conv-1",
      model: "anthropic/claude-sonnet",
      tools: ["Bash", "Read", 123, "mcp__github__list_issues"],
      cwd: "/workspace",
      mcp_servers: [
        { name: "github", status: "connected" },
        { name: "slack", status: "error" },
        { bad: true },
      ],
      permission_mode: "acceptEdits",
      slash_commands: ["/help"],
      memfs_enabled: true,
    });

    expect(snapshot).toEqual({
      mcp_servers: [
        { name: "github", status: "connected" },
        { name: "slack", status: "error" },
      ],
      tools: ["Bash", "Read", "mcp__github__list_issues"],
      cwd: "/workspace",
      permission_mode: "acceptEdits",
      memfs_enabled: true,
    });
  });

  it("ignores non-init and accumulator messages without swallowing them", () => {
    expect(extractSystemInit({ type: "system", subtype: "status" })).toBeUndefined();
    expect(extractSystemInit({ type: "assistant", content: "hello" })).toBeUndefined();
    expect(
      extractSystemInit({
        type: "stream_event",
        uuid: "u1",
        event: { message_type: "assistant_message", content: "hi" },
      }),
    ).toBeUndefined();

    expect(captureSystemInit("conv-ignore", { type: "assistant", content: "hello" })).toBe(false);
    expect(getConversationSystem("conv-ignore")).toBeNull();
  });

  it("stores system/init snapshot per conversation and returns true only for top-level system messages", () => {
    const consumed = captureSystemInit("conv-sys-1", {
      type: "system",
      subtype: "init",
      mcp_servers: [{ name: "linear", status: "ready" }],
      tools: ["mcp__linear__list_issues"],
      cwd: "/repo",
      permission_mode: "standard",
      memfs_enabled: false,
    });

    expect(consumed).toBe(true);
    expect(getConversationSystem("conv-sys-1")).toEqual({
      mcp_servers: [{ name: "linear", status: "ready" }],
      tools: ["mcp__linear__list_issues"],
      cwd: "/repo",
      permission_mode: "standard",
      memfs_enabled: false,
    });
  });
});

describe("updateAgent model_settings merge", () => {
  it("preserves every model_settings key and context_window_limit across a model-only round trip", async () => {
    const initialSettings = {
      parallel_tool_calls: true,
      provider_type: "deepseek",
      temperature: 0.7,
      reasoning: { reasoning_effort: "high" },
      response_format: null,
      strict: false,
      max_output_tokens: 393216,
    };

    let storedAgent = {
      id: "agent-059e2b40",
      name: "Alice v1",
      description: null,
      model: "deepseek/deepseek-flash",
      model_settings: structuredClone(initialSettings),
      llm_config: { context_window: 1_000_000 },
    };

    const calls: Array<Record<string, unknown>> = [];
    const mockSdk = {
      agents: {
        retrieve: vi.fn(async () => structuredClone(storedAgent)),
        update: vi.fn(async (_id: string, body: Record<string, unknown>) => {
          calls.push(structuredClone(body));
          // Simulate a server that replaces model_settings when provided or resets when omitted.
          storedAgent = {
            ...storedAgent,
            ...(body.model !== undefined ? { model: body.model as string } : {}),
            model_settings:
              body.modelSettings !== undefined
                ? structuredClone(body.modelSettings as typeof initialSettings)
                : ({ provider_type: "openai" } as unknown as typeof initialSettings),
            llm_config: {
              context_window:
                body.contextWindowLimit !== undefined
                  ? (body.contextWindowLimit as number)
                  : 1_048_576,
            },
          };
          return structuredClone(storedAgent);
        }),
      },
    };

    const before = await mockSdk.agents.retrieve();
    const updated = await updateAgentWithClient(
      mockSdk as unknown as Parameters<typeof updateAgentWithClient>[0],
      "agent-059e2b40",
      { model: "deepseek/deepseek-v4-pro" },
    );
    const after = await mockSdk.agents.retrieve();

    expect(updated.model).toBe("deepseek/deepseek-v4-pro");
    expect(updated.contextWindow).toBe(1_000_000);
    expect(JSON.stringify(after.model_settings)).toBe(JSON.stringify(before.model_settings));
    expect(calls[0]).toEqual({
      model: "deepseek/deepseek-v4-pro",
      modelSettings: initialSettings,
      contextWindowLimit: 1_000_000,
    });
  });

  it("preserves temperature, reasoning, max_output_tokens, and parallel_tool_calls when setting contextWindowLimit", async () => {
    const initialSettings = {
      parallel_tool_calls: true,
      provider_type: "openai",
      temperature: 0.7,
      reasoning: { reasoning_effort: "high" },
      response_format: null,
      strict: false,
      max_output_tokens: 393216,
    };

    let storedAgent = {
      id: "agent-1",
      name: "Alice v1",
      description: null,
      model: "deepseek/deepseek-flash",
      model_settings: structuredClone(initialSettings),
      llm_config: { context_window: 1_048_576 },
    };

    const mockSdk = {
      agents: {
        retrieve: vi.fn(async () => structuredClone(storedAgent)),
        update: vi.fn(async (_id: string, body: Record<string, unknown>) => {
          expect(body).not.toHaveProperty("model");
          storedAgent = {
            ...storedAgent,
            model_settings: structuredClone(body.modelSettings as typeof initialSettings),
            llm_config: { context_window: body.contextWindowLimit as number },
          };
          return structuredClone(storedAgent);
        }),
      },
    };

    const updated = await updateAgentWithClient(
      mockSdk as unknown as Parameters<typeof updateAgentWithClient>[0],
      "agent-1",
      { contextWindowLimit: 512_000 },
    );
    expect(updated.contextWindow).toBe(512_000);
    expect(storedAgent.model_settings).toEqual(initialSettings);
  });

  it("omits modelSettings when the existing agent has none and reads context_window_limit across all fields", () => {
    const payload = buildAgentUpdatePayload(
      { id: "a1", model: "m1" } as unknown as Parameters<typeof buildAgentUpdatePayload>[0],
      { model: "m2" },
    );
    expect(payload).toEqual({ model: "m2" });

    expect(
      parseContextWindowLimit({
        context_window_limit: 256_000,
        model_settings: { context_window_limit: 128_000 },
        llm_config: { context_window: 64_000 },
      } as unknown as Parameters<typeof parseContextWindowLimit>[0]),
    ).toBe(256_000);
    expect(
      parseContextWindowLimit({
        model_settings: { context_window_limit: 128_000 },
        llm_config: { context_window: 64_000 },
      } as unknown as Parameters<typeof parseContextWindowLimit>[0]),
    ).toBe(128_000);
    expect(
      parseContextWindowLimit({
        llm_config: { context_window: 1_000_000 },
      } as unknown as Parameters<typeof parseContextWindowLimit>[0]),
    ).toBe(1_000_000);
    expect(parseContextWindowLimit({} as unknown as Parameters<typeof parseContextWindowLimit>[0])).toBeNull();
  });
});
