import { beforeEach, describe, expect, it, vi } from "vitest";

type MessageHandler = (message: Record<string, unknown>) => void;

const messageHandlers = new Set<MessageHandler>();
const disconnectHandlers = new Set<() => void>();
let requestCounter = 0;

const requestRaw = vi.fn();
const closeMock = vi.fn(async () => undefined);
const listMemoryMock = vi.fn();
const readMemoryFileMock = vi.fn();
const deleteMemoryFileMock = vi.fn();

vi.mock("@letta-ai/letta-code/app-server-client", () => ({
  createAppServerClient: () => ({
    connect: vi.fn(async () => ({
      onMessage: (handler: MessageHandler) => {
        messageHandlers.add(handler);
        return () => messageHandlers.delete(handler);
      },
      onDisconnect: (handler: () => void) => {
        disconnectHandlers.add(handler);
        return () => disconnectHandlers.delete(handler);
      },
      nextRequestId: (prefix: string) => `${prefix}-${++requestCounter}`,
      requestRaw,
      sendRaw: vi.fn(),
      info: vi.fn(async () => ({ backend: "local" })),
      close: closeMock,
    })),
  }),
}));

vi.mock("../../src/electron/libs/memory", () => ({
  listMemory: listMemoryMock,
  readMemoryFile: readMemoryFileMock,
  deleteMemoryFile: deleteMemoryFileMock,
}));

const control = await import("../../src/electron/libs/control");
const skills = await import("../../src/electron/libs/skills");

function emitServerMessage(message: Record<string, unknown>) {
  for (const handler of messageHandlers) {
    handler(message);
  }
}

describe("skills path filter and frontmatter parsing", () => {
  it("matches only skills/<name>/SKILL.md paths", () => {
    expect(skills.extractSkillFolder("skills/pdf/SKILL.md")).toBe("pdf");
    expect(skills.extractSkillFolder("skills/entregable-escolar/SKILL.md")).toBe(
      "entregable-escolar",
    );
    expect(skills.extractSkillFolder("skills/pdf/scripts/run.sh")).toBeNull();
    expect(skills.extractSkillFolder("skills/nested/sub/SKILL.md")).toBeNull();
    expect(skills.extractSkillFolder("skills/SKILL.md")).toBeNull();
    expect(skills.extractSkillFolder("reference/pdf/SKILL.md")).toBeNull();
  });

  it("parses YAML frontmatter including folded descriptions and falls back when absent", () => {
    const withFm = [
      "---",
      'name: "pdf-tools"',
      "description: >-",
      "  Extract text and tables",
      "  from PDF files.",
      "---",
      "",
      "# PDF Tools",
      "Use pdftotext.",
    ].join("\n");
    expect(skills.parseSkillFrontmatter(withFm, "pdf")).toEqual({
      name: "pdf-tools",
      description: "Extract text and tables from PDF files.",
      body: "# PDF Tools\nUse pdftotext.",
    });

    const withoutFm = "\n\nFirst instruction line\nSecond line";
    expect(skills.parseSkillFrontmatter(withoutFm, "weather")).toEqual({
      name: "weather",
      description: "First instruction line",
      body: withoutFm,
    });
  });
});

describe("MemFS listSkills and deleteSkill", () => {
  beforeEach(() => {
    listMemoryMock.mockReset();
    readMemoryFileMock.mockReset();
    deleteMemoryFileMock.mockReset();
  });

  it("lists skills from agent memory using listMemory + readMemoryFile", async () => {
    listMemoryMock.mockResolvedValue({
      enabled: true,
      files: [
        { path: "MEMORY.md", system: true, description: null, content: "", size: 10, kind: "markdown" },
        { path: "skills/weather/SKILL.md", system: false, description: null, content: "", size: 120, kind: "markdown" },
        { path: "skills/weather/helper.sh", system: false, description: null, content: "", size: 40, kind: "markdown" },
        { path: "skills/pdf/SKILL.md", system: false, description: null, content: "", size: 240, kind: "markdown" },
      ],
    });
    readMemoryFileMock.mockImplementation(async (_agentId: string, path: string) => {
      if (path === "skills/pdf/SKILL.md") {
        return "---\nname: pdf\ndescription: Read PDFs\n---\n\nBody";
      }
      return "Get local weather forecasts.\nMore details.";
    });

    const result = await skills.listSkills("agent-1");
    expect(result).toEqual([
      { name: "pdf", description: "Read PDFs", path: "skills/pdf/SKILL.md", size: 240 },
      {
        name: "weather",
        description: "Get local weather forecasts.",
        path: "skills/weather/SKILL.md",
        size: 120,
      },
    ]);
  });

  it("deletes all files in the skill folder via deleteMemoryFile", async () => {
    listMemoryMock.mockResolvedValue({
      enabled: true,
      files: [
        { path: "skills/weather/SKILL.md", system: false, description: null, content: "", size: 120, kind: "markdown" },
        { path: "skills/weather/helper.sh", system: false, description: null, content: "", size: 40, kind: "markdown" },
        { path: "skills/pdf/SKILL.md", system: false, description: null, content: "", size: 240, kind: "markdown" },
      ],
    });

    await skills.deleteSkill("agent-1", "skills/weather/SKILL.md");

    expect(deleteMemoryFileMock).toHaveBeenCalledTimes(2);
    expect(deleteMemoryFileMock).toHaveBeenCalledWith("agent-1", "skills/weather/SKILL.md");
    expect(deleteMemoryFileMock).toHaveBeenCalledWith("agent-1", "skills/weather/helper.sh");
  });
});

describe("skills transport over control.ts", () => {
  beforeEach(() => {
    messageHandlers.clear();
    disconnectHandlers.clear();
    requestCounter = 0;
    requestRaw.mockReset();
    closeMock.mockReset();
    control.setControlTarget({ url: "ws://127.0.0.1:4500" });
  });

  it("persists the latest update_device_status skills and clears on target reset", async () => {
    const received: unknown[] = [];
    const unsubscribe = skills.subscribeAvailableSkills((list) => received.push(list));

    requestRaw.mockImplementation(async (command: { type: string; request_id: string }) => {
      emitServerMessage({
        type: "update_device_status",
        device_status: {
          current_available_skills: [
            {
              id: "bundled:alpha",
              name: "alpha",
              description: "Alpha skill",
              path: "/srv/skills/alpha",
              source: "bundled",
            },
            {
              id: "global:beta",
              name: "beta",
              description: "Beta skill",
              path: "/home/.letta/skills/beta",
              source: "global",
            },
          ],
        },
      });
      return { type: `${command.type}_response`, request_id: command.request_id, success: true };
    });

    const synced = await skills.syncDeviceStatus({ agentId: "agent-1", conversationId: "conv-9" });

    expect(requestRaw).toHaveBeenCalledWith(
      {
        type: "sync",
        request_id: "sync-1",
        runtime: { agent_id: "agent-1", conversation_id: "conv-9" },
        force_device_status: true,
      },
      expect.any(Object),
    );
    expect(synced).toEqual([
      {
        id: "bundled:alpha",
        name: "alpha",
        description: "Alpha skill",
        path: "/srv/skills/alpha",
        source: "bundled",
      },
      {
        id: "global:beta",
        name: "beta",
        description: "Beta skill",
        path: "/home/.letta/skills/beta",
        source: "global",
      },
    ]);
    expect(skills.getAvailableSkills()).toEqual(synced);
    expect(received.at(-1)).toEqual(synced);

    control.setControlTarget(null);
    expect(skills.getAvailableSkills()).toEqual([]);
    unsubscribe();
  });

  it("sends skill_enable and skill_disable and surfaces failures", async () => {
    requestRaw.mockResolvedValueOnce({
      type: "skill_enable_response",
      request_id: "skill_enable-1",
      success: true,
      skill_name: "alpha",
    });
    expect(await skills.skillEnable("/srv/skills/alpha")).toBe("alpha");
    expect(requestRaw).toHaveBeenLastCalledWith(
      {
        type: "skill_enable",
        request_id: "skill_enable-1",
        skill_path: "/srv/skills/alpha",
      },
      expect.any(Object),
    );

    requestRaw.mockResolvedValueOnce({
      type: "skill_disable_response",
      request_id: "skill_disable-2",
      success: true,
      skill_name: "alpha",
    });
    expect(await skills.skillDisable("alpha")).toBe("alpha");
    expect(requestRaw).toHaveBeenLastCalledWith(
      {
        type: "skill_disable",
        request_id: "skill_disable-2",
        name: "alpha",
      },
      expect.any(Object),
    );

    requestRaw.mockResolvedValueOnce({
      type: "skill_enable_response",
      request_id: "skill_enable-3",
      success: false,
      error: "No SKILL.md found in /missing",
    });
    await expect(skills.skillEnable("/missing")).rejects.toThrow("No SKILL.md found in /missing");
  });
});
