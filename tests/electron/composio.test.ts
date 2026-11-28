import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ComposioAuthConfig, ComposioConnectedAccount } from "../../src/electron/types";

const tempUserData = mkdtempSync(join(tmpdir(), "alice-composio-test-"));

vi.mock("electron", () => ({
  app: { getPath: () => tempUserData },
  shell: { openExternal: vi.fn() },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (v: string) => Buffer.from(v),
    decryptString: (v: Buffer) => v.toString(),
  },
}));

const {
  composioUserIdForAgent,
  connectComposioToolkit,
  parseSessionEnabledToolkits,
  redactSecret,
  resolveAuthConfigForToolkit,
  selectPreferredAuthConfig,
  summarizeConnectedAccounts,
} = await import("../../src/electron/libs/composio");
const {
  buildCustomMcpEntry,
  mergeAgentMcpServer,
  removeAgentMcpServerFromJson,
  summarizeMcpServer,
  writeAgentMcpServer,
} = await import("../../src/electron/libs/letta-settings");

describe("composioUserIdForAgent", () => {
  it("derives a stable unique user_id from the agent id and rejects default/empty", () => {
    expect(composioUserIdForAgent("agent-local-c57b0555")).toBe("agent-local-c57b0555");
    expect(composioUserIdForAgent(" agent-123 ")).toBe("agent-123");
    expect(composioUserIdForAgent("agent-a")).not.toBe(composioUserIdForAgent("agent-b"));
    expect(() => composioUserIdForAgent("")).toThrow();
    expect(() => composioUserIdForAgent("default")).toThrow();
    expect(() => composioUserIdForAgent("DEFAULT")).toThrow();
  });
});

describe("selectPreferredAuthConfig", () => {
  const customEnabled: ComposioAuthConfig = {
    id: "ac_custom",
    type: "custom",
    auth_scheme: "OAUTH2",
    is_composio_managed: false,
    status: "ENABLED",
    toolkit: { slug: "github", name: "GitHub" },
  };
  const managedDisabled: ComposioAuthConfig = {
    id: "ac_managed_off",
    type: "default",
    auth_scheme: "OAUTH2",
    is_composio_managed: true,
    status: "DISABLED",
    toolkit: { slug: "github", name: "GitHub" },
  };
  const managedEnabled: ComposioAuthConfig = {
    id: "ac_managed_on",
    type: "default",
    auth_scheme: "OAUTH2",
    is_composio_managed: true,
    status: "ENABLED",
    toolkit: { slug: "github", name: "GitHub" },
  };

  it("prefers is_composio_managed=true and status=ENABLED", () => {
    expect(selectPreferredAuthConfig([customEnabled, managedDisabled, managedEnabled])).toEqual(
      managedEnabled,
    );
  });

  it("falls back to an enabled custom config when no managed enabled config exists", () => {
    expect(selectPreferredAuthConfig([managedDisabled, customEnabled])).toEqual(customEnabled);
  });

  it("returns null when no enabled auth config exists", () => {
    expect(selectPreferredAuthConfig([])).toBeNull();
    expect(selectPreferredAuthConfig([managedDisabled])).toBeNull();
  });
});

describe("settings.json merge, backup, and parse refusal", () => {
  it("merges mcpServers for the target agent while preserving other agents untouched", () => {
    const otherAgent = {
      agentId: "agent-other",
      baseUrl: "local:/root/.letta/lc-local-backend",
      pinned: true,
      mcpServers: [{ name: "existing-srv", transport: "http", url: "https://other.example/mcp" }],
    };
    const original = JSON.stringify(
      {
        deviceId: "dev-1",
        agents: [
          {
            agentId: "agent-target",
            baseUrl: "local:/root/.letta/lc-local-backend",
            memfs: true,
          },
          otherAgent,
        ],
        env: { LETTA_API_KEY: "at-let-123" },
      },
      null,
      2,
    );

    const merged = mergeAgentMcpServer(
      original,
      "agent-target",
      {
        name: "composio",
        transport: "http",
        url: "https://backend.composio.dev/mcp/sess-1",
        headers: { "x-api-key": "comp-secret" },
      },
      "/root/.letta/settings.json",
    );

    const parsed = JSON.parse(merged) as {
      deviceId: string;
      env: Record<string, string>;
      agents: Array<Record<string, unknown>>;
    };
    expect(parsed.deviceId).toBe("dev-1");
    expect(parsed.env).toEqual({ LETTA_API_KEY: "at-let-123" });
    expect(parsed.agents[1]).toEqual(otherAgent);
    expect(parsed.agents[0]).toEqual({
      agentId: "agent-target",
      baseUrl: "local:/root/.letta/lc-local-backend",
      memfs: true,
      mcpServers: [
        {
          name: "composio",
          transport: "http",
          url: "https://backend.composio.dev/mcp/sess-1",
          headers: { "x-api-key": "comp-secret" },
        },
      ],
    });
  });

  it("backs up to settings.json.bak-<timestamp> before writing", async () => {
    const writes: Array<{ path: string; content: string }> = [];
    const original = JSON.stringify({ agents: [{ agentId: "agent-1", memfs: false }] });

    const result = await writeAgentMcpServer(
      "agent-1",
      { name: "custom", transport: "http", url: "https://mcp.example/sse" },
      "/root/.letta/settings.json",
      {
        readFile: async () => original,
        writeFile: async (path, content) => {
          writes.push({ path, content });
        },
        now: () => 1700000000000,
      },
    );

    expect(result).toEqual({
      settingsPath: "/root/.letta/settings.json",
      backupPath: "/root/.letta/settings.json.bak-1700000000000",
    });
    expect(writes).toHaveLength(2);
    expect(writes[0]).toEqual({
      path: "/root/.letta/settings.json.bak-1700000000000",
      content: original,
    });
    expect(writes[1]!.path).toBe("/root/.letta/settings.json");
    expect(JSON.parse(writes[1]!.content).agents[0].mcpServers).toHaveLength(1);
  });

  it("refuses to write when the existing settings.json does not parse", async () => {
    const writeFile = vi.fn();
    await expect(
      writeAgentMcpServer(
        "agent-1",
        { name: "composio", transport: "http", url: "https://example.com/mcp" },
        "/root/.letta/settings.json",
        {
          readFile: async () => "{ invalid json !!!",
          writeFile,
          now: () => 123,
        },
      ),
    ).rejects.toThrow(/invalid JSON/i);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("builds valid custom MCP entries and masks secret values in summaries", () => {
    const entry = buildCustomMcpEntry({
      name: "my-http",
      transport: "http",
      url: "https://mcp.example.com/v1",
      headers: { Authorization: "Bearer super-secret-token" },
    });
    const summary = summarizeMcpServer(entry);
    expect(summary).toEqual({
      name: "my-http",
      transport: "http",
      url: "https://mcp.example.com/v1",
      headerKeys: ["Authorization"],
    });
    expect(JSON.stringify(summary)).not.toContain("super-secret-token");
    expect(redactSecret("Error with ak_secret_123 inside", "ak_secret_123")).toBe(
      "Error with [REDACTED] inside",
    );
  });
});

describe("resolveAuthConfigForToolkit & no_auth connect", () => {
  it("reuses an existing managed auth config without creating a new one", async () => {
    const createManagedAuthConfig = vi.fn();
    const saveAuthConfigId = vi.fn();

    const result = await resolveAuthConfigForToolkit(
      "googledocs",
      { name: "Google Docs", no_auth: false, auth_schemes: ["OAUTH2"] },
      {
        listAuthConfigs: async () => [
          {
            id: "ac_managed_1",
            type: "default",
            auth_scheme: "OAUTH2",
            is_composio_managed: true,
            status: "ENABLED",
            toolkit: { slug: "googledocs", name: "Google Docs" },
          },
        ],
        createManagedAuthConfig,
        getStoredAuthConfigId: () => null,
        saveAuthConfigId,
      },
    );

    expect(result).toMatchObject({ skipAuth: false, authConfigId: "ac_managed_1", created: false });
    expect(createManagedAuthConfig).not.toHaveBeenCalled();
    expect(saveAuthConfigId).toHaveBeenCalledWith("googledocs", "ac_managed_1");
  });

  it("creates a managed auth config on miss, stores it per toolkit, and reuses it on retry", async () => {
    const stored = new Map<string, string>();
    const createManagedAuthConfig = vi.fn().mockResolvedValue("ac_created_99");

    const first = await resolveAuthConfigForToolkit(
      "googledocs",
      { name: "Google Docs", no_auth: false, auth_schemes: ["OAUTH2"] },
      {
        listAuthConfigs: async () => [],
        createManagedAuthConfig,
        getStoredAuthConfigId: (slug) => stored.get(slug) ?? null,
        saveAuthConfigId: (slug, id) => {
          if (id) stored.set(slug, id);
          else stored.delete(slug);
        },
      },
    );

    expect(first).toMatchObject({ skipAuth: false, authConfigId: "ac_created_99", created: true });
    expect(createManagedAuthConfig).toHaveBeenCalledWith("googledocs", "Google Docs");
    expect(stored.get("googledocs")).toBe("ac_created_99");

    const second = await resolveAuthConfigForToolkit(
      "googledocs",
      { name: "Google Docs", no_auth: false, auth_schemes: ["OAUTH2"] },
      {
        listAuthConfigs: async () => [],
        createManagedAuthConfig,
        getStoredAuthConfigId: (slug) => stored.get(slug) ?? null,
        saveAuthConfigId: (slug, id) => {
          if (id) stored.set(slug, id);
          else stored.delete(slug);
        },
      },
    );

    expect(second).toMatchObject({ skipAuth: false, authConfigId: "ac_created_99", created: false });
    expect(createManagedAuthConfig).toHaveBeenCalledTimes(1);
  });

  it("includes Composio error, auth_schemes, and auth_guide_url when managed config creation fails", async () => {
    await expect(
      resolveAuthConfigForToolkit(
        "custom_app",
        { name: "Custom App", no_auth: false, auth_schemes: ["API_KEY", "OAUTH2"] },
        {
          listAuthConfigs: async () => [],
          createManagedAuthConfig: async () => {
            throw new Error("Composio API error (400): Managed auth not available");
          },
          getStoredAuthConfigId: () => null,
          saveAuthConfigId: vi.fn(),
          getToolkitInfo: async () => ({
            slug: "custom_app",
            name: "Custom App",
            description: "",
            logo: "",
            categories: [],
            auth_schemes: ["API_KEY", "OAUTH2"],
            no_auth: false,
            auth_guide_url: "https://docs.composio.dev/toolkits/custom_app",
            tools_count: 5,
            type: "native",
            toolkit_type: "api",
          }),
        },
      ),
    ).rejects.toThrow(
      /Managed auth not available.*API_KEY, OAUTH2.*https:\/\/docs\.composio\.dev\/toolkits\/custom_app/,
    );
  });

  it("skips auth config and connect link for no_auth toolkits and attaches MCP directly", async () => {
    vi.stubEnv("COMPOSIO_API_KEY", "ak_test_env");
    const startCallback = vi.fn();
    const createLink = vi.fn();
    const attachAgent = vi.fn().mockResolvedValue({
      sessionId: "sess_no_auth",
      settingsPath: "/root/.letta/settings.json",
      backupPath: "/root/.letta/settings.json.bak-1",
    });

    const result = await connectComposioToolkit(
      "agent-local-1",
      "hackernews",
      { name: "Hacker News", no_auth: true, auth_schemes: [] },
      {
        startCallback,
        createLink,
        attachAgent,
      },
    );

    expect(startCallback).not.toHaveBeenCalled();
    expect(createLink).not.toHaveBeenCalled();
    expect(attachAgent).toHaveBeenCalledWith("agent-local-1", ["hackernews"]);
    expect(result).toEqual({
      connectedAccountId: null,
      toolkitSlug: "hackernews",
      status: "NO_AUTH",
      sessionId: "sess_no_auth",
      restartRequired: true,
      authConfigId: null,
      redirectUrl: null,
      skippedAuth: true,
    });
    vi.unstubAllEnvs();
  });
});

describe("summarizeConnectedAccounts", () => {
  it("keeps only ACTIVE accounts deduplicated by newest and surfaces EXPIRED only when no ACTIVE exists", () => {
    const accounts: ComposioConnectedAccount[] = [
      {
        id: "ca_cal_old",
        toolkitSlug: "googlecalendar",
        status: "ACTIVE",
        authConfigId: "ac_cal",
        isDisabled: false,
        createdAt: "2026-10-01T10:00:00Z",
        updatedAt: "2026-10-01T10:00:00Z",
      },
      {
        id: "ca_cal_new",
        toolkitSlug: "googlecalendar",
        status: "ACTIVE",
        authConfigId: "ac_cal",
        isDisabled: false,
        createdAt: "2026-11-01T10:00:00Z",
        updatedAt: "2026-11-02T10:00:00Z",
      },
      {
        id: "ca_docs_expired",
        toolkitSlug: "googledocs",
        status: "EXPIRED",
        authConfigId: "ac_docs",
        isDisabled: false,
        createdAt: "2026-09-01T10:00:00Z",
        updatedAt: "2026-09-01T10:00:00Z",
      },
      {
        id: "ca_docs_active",
        toolkitSlug: "googledocs",
        status: "ACTIVE",
        authConfigId: "ac_docs",
        isDisabled: false,
        createdAt: "2026-11-05T10:00:00Z",
        updatedAt: "2026-11-05T10:00:00Z",
      },
      {
        id: "ca_outlook_expired",
        toolkitSlug: "outlook",
        status: "EXPIRED",
        authConfigId: "ac_outlook",
        isDisabled: false,
        createdAt: "2026-10-10T10:00:00Z",
        updatedAt: "2026-10-10T10:00:00Z",
      },
      {
        id: "ca_slack_init",
        toolkitSlug: "slack",
        status: "INITIALIZING",
        authConfigId: "ac_slack",
        isDisabled: false,
        createdAt: "2026-11-10T10:00:00Z",
        updatedAt: "2026-11-10T10:00:00Z",
      },
      {
        id: "ca_notion_initiated",
        toolkitSlug: "notion",
        status: "INITIATED",
        authConfigId: "ac_notion",
        isDisabled: false,
        createdAt: "2026-11-11T10:00:00Z",
        updatedAt: "2026-11-11T10:00:00Z",
      },
    ];

    const summary = summarizeConnectedAccounts(accounts);
    expect(summary.active.map((a) => ({ id: a.id, slug: a.toolkitSlug, count: a.accountCount }))).toEqual([
      { id: "ca_cal_new", slug: "googlecalendar", count: 2 },
      { id: "ca_docs_active", slug: "googledocs", count: 1 },
    ]);
    expect(summary.expired.map((a) => ({ id: a.id, slug: a.toolkitSlug }))).toEqual([
      { id: "ca_outlook_expired", slug: "outlook" },
    ]);
  });

  it("returns empty active and expired lists when only transient statuses exist", () => {
    const summary = summarizeConnectedAccounts([
      {
        id: "ca_1",
        toolkitSlug: "gmail",
        status: "INITIALIZING",
        authConfigId: "ac_1",
        isDisabled: false,
        createdAt: "",
        updatedAt: "",
      },
    ]);
    expect(summary).toEqual({ active: [], expired: [] });
  });
});

describe("parseSessionEnabledToolkits & removeAgentMcpServerFromJson", () => {
  it("parses Composio session toolkit filters cleanly", () => {
    expect(parseSessionEnabledToolkits(undefined)).toBeNull();
    expect(parseSessionEnabledToolkits(null)).toBeNull();
    expect(parseSessionEnabledToolkits({})).toBeNull();
    expect(parseSessionEnabledToolkits(["gmail", " googledocs "])).toEqual(["gmail", "googledocs"]);
    expect(parseSessionEnabledToolkits({ enable: ["gmail", ""] })).toEqual(["gmail"]);
    expect(parseSessionEnabledToolkits({ enable: [] })).toEqual([]);
  });

  it("removes a named MCP server from an agent entry cleanly while preserving others", () => {
    const original = JSON.stringify({
      agents: [
        {
          agentId: "agent-1",
          mcpServers: [
            { name: "composio", transport: "http", url: "https://example.com/mcp" },
            { name: "custom", transport: "sse", url: "https://custom.example/sse" },
          ],
        },
        {
          agentId: "agent-2",
          mcpServers: [{ name: "composio", transport: "http", url: "https://other.example/mcp" }],
        },
      ],
    });

    const nextJson = removeAgentMcpServerFromJson(
      original,
      "agent-1",
      "composio",
      "/root/.letta/settings.json",
    );
    expect(nextJson).not.toBeNull();
    const updated = JSON.parse(nextJson!);
    expect(updated.agents[0].mcpServers).toEqual([
      { name: "custom", transport: "sse", url: "https://custom.example/sse" },
    ]);
    expect(updated.agents[1].mcpServers).toEqual([
      { name: "composio", transport: "http", url: "https://other.example/mcp" },
    ]);
  });
});
