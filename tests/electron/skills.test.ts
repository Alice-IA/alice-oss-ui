import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MessageHandler = (message: Record<string, unknown>) => void;

const messageHandlers = new Set<MessageHandler>();
const disconnectHandlers = new Set<() => void>();
let requestCounter = 0;

const requestRaw = vi.fn();
const closeMock = vi.fn(async () => undefined);
const listMemoryMock = vi.fn();
const readMemoryFileMock = vi.fn();
const writeMemoryFileMock = vi.fn();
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
  writeMemoryFile: writeMemoryFileMock,
  deleteMemoryFile: deleteMemoryFileMock,
}));

const control = await import("../../src/electron/libs/control");
const skills = await import("../../src/electron/libs/skills");

function emitServerMessage(message: Record<string, unknown>) {
  for (const handler of messageHandlers) {
    handler(message);
  }
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function bytesResponse(content: string | Uint8Array, status = 200): Response {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  return new Response(Buffer.from(bytes), { status });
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

  it("extracts needsSetup only when explicitly declared in frontmatter", () => {
    const withSetup = "---\nname: calendar\ndescription: Calendar\nneeds_setup: true\n---\n\nBody";
    expect(skills.parseSkillFrontmatter(withSetup, "calendar")).toEqual({
      name: "calendar",
      description: "Calendar",
      body: "Body",
      needsSetup: true,
    });
  });

  it("derives safe MemFS skill folder names from frontmatter name with folder fallback", () => {
    expect(skills.deriveSkillFolderName("pdf-tools", "pdf")).toBe("pdf-tools");
    expect(skills.deriveSkillFolderName("Letta Conversations API", "conversations")).toBe(
      "letta-conversations-api",
    );
    expect(skills.deriveSkillFolderName("", "my-skill")).toBe("my-skill");
    expect(skills.deriveSkillFolderName("..", "safe-folder")).toBe("safe-folder");
  });
});

describe("GitHub URL parsing", () => {
  it("parses tree form, bare repo URLs, and branches with slashes", () => {
    expect(
      skills.parseGitHubSkillUrl("https://github.com/letta-ai/skills/tree/main/tools/pdf"),
    ).toEqual({
      kind: "tree",
      owner: "letta-ai",
      repo: "skills",
      treeSegments: ["main", "tools", "pdf"],
    });

    expect(skills.parseGitHubSkillUrl("https://github.com/owner/my-skill")).toEqual({
      kind: "repo",
      owner: "owner",
      repo: "my-skill",
    });

    expect(skills.parseGitHubSkillUrl("https://github.com/owner/my-skill.git/")).toEqual({
      kind: "repo",
      owner: "owner",
      repo: "my-skill",
    });

    expect(
      skills.parseGitHubSkillUrl(
        "https://github.com/owner/repo/tree/feature/nested-branch/skills/demo",
      ),
    ).toEqual({
      kind: "tree",
      owner: "owner",
      repo: "repo",
      treeSegments: ["feature", "nested-branch", "skills", "demo"],
    });
  });

  it("rejects non-plain https://github.com URLs and non-tree links", () => {
    for (const bad of [
      "",
      "http://github.com/owner/repo",
      "https://gitlab.com/owner/repo",
      "https://raw.githubusercontent.com/owner/repo/main/SKILL.md",
      "git@github.com:owner/repo.git",
      "https://github.com/owner/repo/blob/main/SKILL.md",
      "https://github.com/owner/repo/tree/main?tab=readme",
      "https://github.com/owner",
      "https://github.com/owner/repo/tree/main/../secret",
    ]) {
      expect(() => skills.parseGitHubSkillUrl(bad)).toThrow();
    }
  });
});

describe("MemFS listSkills and deleteSkill", () => {
  beforeEach(() => {
    listMemoryMock.mockReset();
    readMemoryFileMock.mockReset();
    writeMemoryFileMock.mockReset();
    deleteMemoryFileMock.mockReset();
  });

  it("lists skills from agent memory using listMemory + readMemoryFile with file counts", async () => {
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
      { name: "pdf", description: "Read PDFs", path: "skills/pdf/SKILL.md", size: 240, fileCount: 1 },
      {
        name: "weather",
        description: "Get local weather forecasts.",
        path: "skills/weather/SKILL.md",
        size: 120,
        fileCount: 2,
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
    expect(deleteMemoryFileMock).toHaveBeenCalledWith("agent-1", "skills/weather/helper.sh");
    expect(deleteMemoryFileMock).toHaveBeenCalledWith("agent-1", "skills/weather/SKILL.md");
  });
});

describe("GitHub installer and live collection", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    listMemoryMock.mockReset();
    readMemoryFileMock.mockReset();
    writeMemoryFileMock.mockReset();
    deleteMemoryFileMock.mockReset();
    skills.resetSkillCollectionCache();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("resolves a branch containing slashes, preserves references/ and LICENSE, and extracts frontmatter name", async () => {
    listMemoryMock.mockResolvedValue({ enabled: true, files: [] });
    writeMemoryFileMock.mockResolvedValue(undefined);

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input);
      // Longest prefix fails (feature/v2/skills/demo as branch), shorter prefix (feature/v2) resolves
      if (url === "https://api.github.com/repos/acme/repo/contents?ref=feature%2Fv2%2Fskills%2Fdemo") {
        return jsonResponse({ message: "Not Found" }, 404);
      }
      if (url === "https://api.github.com/repos/acme/repo/contents/demo?ref=feature%2Fv2%2Fskills") {
        return jsonResponse({ message: "Not Found" }, 404);
      }
      if (url === "https://api.github.com/repos/acme/repo/contents/skills/demo?ref=feature%2Fv2") {
        return jsonResponse([
          {
            name: "SKILL.md",
            path: "skills/demo/SKILL.md",
            type: "file",
            size: 64,
            download_url: "https://raw.githubusercontent.com/acme/repo/feature/v2/skills/demo/SKILL.md",
          },
          {
            name: "LICENSE",
            path: "skills/demo/LICENSE",
            type: "file",
            size: 32,
            download_url: "https://raw.githubusercontent.com/acme/repo/feature/v2/skills/demo/LICENSE",
          },
          {
            name: "references",
            path: "skills/demo/references",
            type: "dir",
          },
        ]);
      }
      if (
        url ===
        "https://api.github.com/repos/acme/repo/contents/skills/demo/references?ref=feature%2Fv2"
      ) {
        return jsonResponse([
          {
            name: "guide.md",
            path: "skills/demo/references/guide.md",
            type: "file",
            size: 20,
            download_url:
              "https://raw.githubusercontent.com/acme/repo/feature/v2/skills/demo/references/guide.md",
          },
        ]);
      }
      if (url.endsWith("/SKILL.md")) {
        return bytesResponse("---\nname: demo-custom\ndescription: Demo skill\n---\n\n# Demo");
      }
      if (url.endsWith("/LICENSE")) {
        return bytesResponse("MIT License");
      }
      if (url.endsWith("/guide.md")) {
        return bytesResponse("# Reference guide");
      }
      return jsonResponse({ message: "Unexpected URL: " + url }, 404);
    });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const progressUpdates: Array<{ completed: number; total: number }> = [];
    const result = await skills.installSkillFromGitHub(
      {
        agentId: "agent-1",
        url: "https://github.com/acme/repo/tree/feature/v2/skills/demo",
        installId: "inst-1",
      },
      (p) => progressUpdates.push({ completed: p.completed, total: p.total }),
    );

    expect(result).toEqual({
      status: "installed",
      skillName: "demo-custom",
      folder: "demo-custom",
      fileCount: 3,
    });
    expect(writeMemoryFileMock).toHaveBeenCalledWith(
      "agent-1",
      "skills/demo-custom/SKILL.md",
      "---\nname: demo-custom\ndescription: Demo skill\n---\n\n# Demo",
      { encoding: "utf8" },
    );
    expect(writeMemoryFileMock).toHaveBeenCalledWith(
      "agent-1",
      "skills/demo-custom/LICENSE",
      "MIT License",
      { encoding: "utf8" },
    );
    expect(writeMemoryFileMock).toHaveBeenCalledWith(
      "agent-1",
      "skills/demo-custom/references/guide.md",
      "# Reference guide",
      { encoding: "utf8" },
    );
    expect(progressUpdates.at(-1)).toEqual({ completed: 3, total: 3 });
  });

  it("refuses to install when SKILL.md is missing at the folder root", async () => {
    globalThis.fetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === "https://api.github.com/repos/acme/repo") {
        return jsonResponse({ default_branch: "main" });
      }
      return jsonResponse([{ name: "README.md", path: "README.md", type: "file", size: 12 }]);
    }) as unknown as typeof fetch;

    await expect(
      skills.installSkillFromGitHub({
        agentId: "agent-1",
        url: "https://github.com/acme/repo",
        installId: "inst-missing",
      }),
    ).rejects.toThrow("SKILL.md");
    expect(writeMemoryFileMock).not.toHaveBeenCalled();
  });

  it("returns conflict instead of silently overwriting an existing skill, and replaces when overwrite=true", async () => {
    listMemoryMock.mockResolvedValue({
      enabled: true,
      files: [
        {
          path: "skills/pdf-tools/SKILL.md",
          system: false,
          description: null,
          content: "",
          size: 50,
          kind: "markdown",
        },
      ],
    });
    readMemoryFileMock.mockResolvedValue("---\nname: pdf-tools\ndescription: Old\n---\n\nOld");
    writeMemoryFileMock.mockResolvedValue(undefined);
    deleteMemoryFileMock.mockResolvedValue(undefined);

    globalThis.fetch = vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url === "https://api.github.com/repos/acme/repo/contents/pdf?ref=main") {
        return jsonResponse([
          {
            name: "SKILL.md",
            path: "pdf/SKILL.md",
            type: "file",
            size: 40,
            download_url: "https://raw.githubusercontent.com/acme/repo/main/pdf/SKILL.md",
          },
        ]);
      }
      if (url.startsWith("https://api.github.com/")) {
        return jsonResponse({ message: "Not Found" }, 404);
      }
      return bytesResponse("---\nname: pdf-tools\ndescription: New\n---\n\nNew");
    }) as unknown as typeof fetch;

    const conflictResult = await skills.installSkillFromGitHub({
      agentId: "agent-1",
      url: "https://github.com/acme/repo/tree/main/pdf",
      installId: "inst-conflict",
    });

    expect(conflictResult).toEqual({
      status: "conflict",
      skillName: "pdf-tools",
      folder: "pdf-tools",
      existingPath: "skills/pdf-tools/SKILL.md",
    });
    expect(writeMemoryFileMock).not.toHaveBeenCalled();

    const overwriteResult = await skills.installSkillFromGitHub({
      agentId: "agent-1",
      url: "https://github.com/acme/repo/tree/main/pdf",
      installId: "inst-overwrite",
      overwrite: true,
    });

    expect(overwriteResult).toEqual({
      status: "installed",
      skillName: "pdf-tools",
      folder: "pdf-tools",
      fileCount: 1,
    });
    expect(deleteMemoryFileMock).toHaveBeenCalledWith("agent-1", "skills/pdf-tools/SKILL.md");
    expect(writeMemoryFileMock).toHaveBeenCalledTimes(1);
  });

  it("loads the live collection from GitHub and preserves cache when a subsequent refresh fails", async () => {
    let shouldFail = false;
    globalThis.fetch = vi.fn(async (input: string | URL) => {
      if (shouldFail) throw new Error("Network offline");
      const url = String(input);
      if (url.includes("/git/trees/main")) {
        return jsonResponse({
          truncated: false,
          tree: [
            { path: "tools/pdf/SKILL.md", type: "blob", size: 100 },
            { path: "tools/pdf/LICENSE", type: "blob", size: 50 },
            { path: "letta/conversations/SKILL.md", type: "blob", size: 120 },
          ],
        });
      }
      if (url.endsWith("tools/pdf/SKILL.md")) {
        return bytesResponse("---\nname: pdf\ndescription: Read PDFs\n---\n\nBody");
      }
      return bytesResponse(
        "---\nname: Letta Conversations API\ndescription: Manage threads\n---\n\nBody",
      );
    }) as unknown as typeof fetch;

    const first = await skills.listSkillCollection(true);
    expect(first.error).toBeNull();
    expect(first.items).toHaveLength(2);
    expect(first.items.map((item) => [item.name, item.fileCount])).toEqual([
      ["Letta Conversations API", 1],
      ["pdf", 2],
    ]);

    shouldFail = true;
    const second = await skills.listSkillCollection(true);
    expect(second.error).toContain("Network offline");
    expect(second.items).toHaveLength(2);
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
