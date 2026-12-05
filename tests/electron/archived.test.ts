import { beforeEach, describe, expect, it, vi } from "vitest";

const listMock = vi.fn();
const listMessagesMock = vi.fn();
const retrieveMock = vi.fn();
const updateMock = vi.fn();
const agentsListMock = vi.fn(async () => []);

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

vi.mock("../../src/electron/libs/control", () => ({
  serverBackend: vi.fn(async () => "remote"),
  setControlTarget: vi.fn(),
}));

vi.mock("../../src/electron/libs/settings", () => ({
  forgetConversation: vi.fn(),
  getConnectionConfig: () => ({
    backend: "remote",
    serverUrl: "ws://127.0.0.1:4500",
    serverToken: "",
    apiKey: "",
    apiBaseUrl: "",
  }),
  getConversationCwd: () => null,
  getPermissionMode: () => "standard",
  getSettings: () => ({ agentId: null }),
  load: () => ({ executionMode: "local" }),
  rememberCwd: vi.fn(),
  setAgentId: vi.fn(),
}));

vi.mock("@letta-ai/letta-agent-sdk", () => ({
  LettaAgentClient: class {
    agents = { list: agentsListMock };
    conversations = {
      list: listMock,
      listMessages: listMessagesMock,
      retrieve: retrieveMock,
      update: updateMock,
    };
    close = vi.fn(async () => undefined);
  },
  createTranscriptAccumulator: vi.fn(),
}));

const runtime = await import("../../src/electron/libs/runtime");

describe("archived conversations in runtime", () => {
  beforeEach(async () => {
    listMock.mockReset();
    listMessagesMock.mockReset();
    retrieveMock.mockReset();
    updateMock.mockReset();
    await runtime.reconnect();
  });

  it("filters archived === true and projects enriched titles and timestamps", async () => {
    listMock.mockResolvedValue([
      {
        id: "conv-active",
        agent_id: "agent-1",
        summary: "Active chat",
        last_message_at: "2026-01-03T00:00:00Z",
        archived: false,
      },
      {
        id: "conv-archived-real",
        agent_id: "agent-1",
        summary: null,
        last_message_at: null,
        archived: true,
      },
      {
        id: "conv-archived-husk",
        agent_id: "agent-1",
        summary: "Empty husk",
        last_message_at: "2026-01-02T00:00:00Z",
        archived: true,
      },
    ]);

    listMessagesMock.mockImplementation(async (id: string) => ({
      messages: id === "conv-archived-husk" ? [] : [{ id: "m1" }],
    }));

    retrieveMock.mockResolvedValue({
      id: "conv-archived-real",
      agent_id: "agent-1",
      summary: "Recovered archived title",
      last_message_at: "2026-01-04T12:00:00Z",
      archived: true,
    });

    const archived = await runtime.listArchivedConversations("agent-1");
    expect(archived).toHaveLength(1);
    expect(archived[0]).toMatchObject({
      id: "conv-archived-real",
      agentId: "agent-1",
      title: "Recovered archived title",
      updatedAt: Date.parse("2026-01-04T12:00:00Z"),
      archived: true,
    });

    const active = await runtime.listConversations("agent-1");
    // Main chat is the agent's default thread and always leads the list.
    expect(active.map((c) => c.id)).toEqual(["agent-1", "conv-active"]);
    expect(active[0]).toMatchObject({ title: "Main chat", isDefault: true });
    expect(active[1].isDefault).toBeUndefined();
  });

  it("restores a conversation by setting archived: false", async () => {
    updateMock.mockResolvedValue({
      id: "conv-archived-real",
      agent_id: "agent-1",
      summary: "Restored chat",
      last_message_at: "2026-01-04T12:00:00Z",
      archived: false,
    });

    await runtime.restoreConversation("conv-archived-real");

    expect(updateMock).toHaveBeenCalledWith("conv-archived-real", { archived: false });
  });
});
