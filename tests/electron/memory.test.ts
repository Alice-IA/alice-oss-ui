import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
const requestChunks = vi.fn();
vi.mock("../../src/electron/libs/control", () => ({ request, requestChunks }));

const memory = await import("../../src/electron/libs/memory");

/** The commands sent to the runtime, as [type, body] pairs. */
const sent = () => request.mock.calls.map(([type, body]) => [type, body]);

/** Answer `read_memory_file` with `content`, or fail it when the file does not exist. */
function fileOnDisk(content: string | null) {
  return async (type: string) => {
    if (type !== "read_memory_file") return {};
    if (content === null) throw new Error("File not found");
    return { content };
  };
}

beforeEach(() => {
  request.mockReset();
  requestChunks.mockReset();
  memory.clearMemoryCaches();
});

describe("listMemory", () => {
  it("joins the chunks, sorts by path, and leaves image bytes out", async () => {
    requestChunks.mockResolvedValue([
      {
        memfs_enabled: true,
        entries: [
          { relative_path: "reference/b.md", is_system: false, description: "B", content: "b", size: 1 },
          { relative_path: "profile.png", is_system: false, description: null, content: "AAAA", size: 4, kind: "image" },
        ],
      },
      {
        entries: [
          { relative_path: "MEMORY.md", is_system: true, description: null, content: "# Memory", size: 8, kind: "markdown" },
        ],
      },
    ]);

    const overview = await memory.listMemory("agent-1");
    expect(requestChunks).toHaveBeenCalledWith("list_memory", { agent_id: "agent-1" });
    expect(overview.enabled).toBe(true);
    expect(overview.files.map((file) => file.path)).toEqual(["MEMORY.md", "profile.png", "reference/b.md"]);
    expect(overview.files[0]).toMatchObject({ system: true, kind: "markdown", content: "# Memory" });
    expect(overview.files[1]).toMatchObject({ kind: "image", content: "" });
  });

  it("reports agents that do not use file-based memory", async () => {
    requestChunks.mockResolvedValue([{ memfs_enabled: false, entries: [] }]);
    expect(await memory.listMemory("agent-1")).toEqual({
      enabled: false,
      files: [],
      graph: { nodes: [], edges: [] },
    });
  });

  it("assigns four regions accurately, keeps reference assets in reference, and excludes internal paths", () => {
    // Core
    expect(memory.memoryNodeRegion("MEMORY.md", true, true)).toBe("core");
    expect(memory.memoryNodeRegion("persona.md", true, true)).toBe("core");
    expect(memory.memoryNodeRegion("notes.md", false, true)).toBe("core");

    // Skills (markdown and scripts)
    expect(memory.memoryNodeRegion("skills/pdf/SKILL.md", false, true)).toBe("skills");
    expect(memory.memoryNodeRegion("skills/setting-profile-images/scripts/set_profile_image.py", false, false)).toBe("skills");

    // Reference (markdown and attachments inside reference/**/assets/**)
    expect(memory.memoryNodeRegion("reference/architecture.md", false, true)).toBe("reference");
    expect(memory.memoryNodeRegion("reference/assets/diagram.png", false, false)).toBe("reference");
    expect(memory.memoryNodeRegion("reference/assets/budget.xlsx", false, false)).toBe("reference");
    expect(memory.memoryNodeRegion("reference/projects/assets/alice-design-sheet.png", false, false)).toBe("reference");
    expect(memory.memoryNodeRegion("projects/roadmap.md", false, true)).toBe("projects");

    // Assets (non-markdown outside internal paths and outside region assets/ folders)
    expect(memory.memoryNodeRegion("profile.png", false, false)).toBe("assets");
    expect(memory.memoryNodeRegion("uploads/photo.jpg", false, false)).toBe("assets");

    // Internal exclusions
    expect(memory.memoryNodeRegion(".letta/config.json", false, false)).toBeNull();
    expect(memory.memoryNodeRegion("state/emotions.json", false, false)).toBeNull();
  });

  it("parses and resolves wikilinks across alias forms, classifies assets, and drops dead links and internals", async () => {
    requestChunks.mockResolvedValue([
      {
        memfs_enabled: true,
        entries: [
          {
            relative_path: "MEMORY.md",
            is_system: true,
            description: null,
            content: [
              "See [[reference/guide]]",
              "and [[reference/guide.md]]",
              "and [[/reference/notes]]",
              "and [[/reference/notes.md]]",
              "and [[skills/helper/SKILL.md|Helper]]",
              "and [[reference/missing]]",
              "and [[/does/not/exist.md]]",
              "and self [[MEMORY.md]]",
            ].join("\n"),
            size: 200,
            kind: "markdown",
            mime_type: "text/markdown",
          },
          {
            relative_path: "reference/guide.md",
            is_system: false,
            description: "Guide",
            content: "Back to [[/MEMORY]] and [[notes]]",
            size: 120,
            kind: "markdown",
            mime_type: "text/markdown",
          },
          {
            relative_path: "reference/notes.md",
            is_system: false,
            description: "Notes",
            content: "Plain text without links",
            size: 90,
            kind: "markdown",
            mime_type: "text/markdown",
          },
          {
            relative_path: "reference/assets/sheet.xlsx",
            is_system: false,
            description: null,
            content: "",
            size: 8192,
            kind: "binary",
            mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          },
          {
            relative_path: "reference/projects/assets/mockup.png",
            is_system: false,
            description: null,
            content: "AAAA",
            size: 5120,
            kind: "image",
            mime_type: "image/png",
          },
          {
            relative_path: "skills/helper/SKILL.md",
            is_system: false,
            description: "Helper skill",
            content: "Uses [[reference/guide#section]]",
            size: 140,
            kind: "markdown",
            mime_type: "text/markdown",
          },
          {
            relative_path: "skills/helper/scripts/run.py",
            is_system: false,
            description: null,
            content: "",
            size: 320,
            kind: "code",
            mime_type: "text/x-python",
          },
          {
            relative_path: "profile.png",
            is_system: false,
            description: null,
            content: "AAAA",
            size: 4096,
            kind: "image",
            mime_type: "image/png",
          },
          {
            relative_path: ".letta/config.json",
            is_system: false,
            description: null,
            content: "{}",
            size: 24,
            kind: "json",
            mime_type: "application/json",
          },
          {
            relative_path: "state/emotions.json",
            is_system: false,
            description: null,
            content: "{}",
            size: 64,
            kind: "json",
            mime_type: "application/json",
          },
        ],
      },
    ]);

    const overview = await memory.listMemory("agent-graph");
    expect(overview.graph.nodes.map((n) => [n.path, n.region])).toEqual([
      ["MEMORY.md", "core"],
      ["profile.png", "assets"],
      ["reference/assets/sheet.xlsx", "reference"],
      ["reference/guide.md", "reference"],
      ["reference/notes.md", "reference"],
      ["reference/projects/assets/mockup.png", "reference"],
      ["skills/helper/scripts/run.py", "skills"],
      ["skills/helper/SKILL.md", "skills"],
    ]);
    expect(overview.graph.nodes.some((n) => n.path.startsWith(".letta/") || n.path.startsWith("state/"))).toBe(false);
    expect(overview.graph.edges).toEqual([
      { source: "MEMORY.md", target: "reference/guide.md", kind: "link" },
      { source: "MEMORY.md", target: "reference/notes.md", kind: "link" },
      { source: "MEMORY.md", target: "skills/helper/SKILL.md", kind: "link" },
      { source: "reference/guide.md", target: "MEMORY.md", kind: "link" },
      { source: "reference/guide.md", target: "reference/notes.md", kind: "link" },
      { source: "skills/helper/SKILL.md", target: "reference/guide.md", kind: "link" },
    ]);

    const guideNode = overview.graph.nodes.find((n) => n.path === "reference/guide.md");
    expect(guideNode?.linkCount).toBe(4);

    // Per-agent graph cache reuses the same graph instance when files are unchanged.
    const second = await memory.listMemory("agent-graph");
    expect(second.graph).toBe(overview.graph);
  });
});

describe("writeMemoryFile", () => {
  it("writes the file as a commit", async () => {
    request.mockImplementation(fileOnDisk(null));
    await memory.writeMemoryFile("agent-1", "  notes.md ", "hello");
    expect(sent().at(-1)).toEqual([
      "write_memory_file",
      { agent_id: "agent-1", path: "notes.md", content: "hello", commit_message: "Edit notes.md in Alice Desktop" },
    ]);
  });

  it("removes a new file again when the runtime rejects it", async () => {
    request.mockImplementation(async (type: string, body: { content?: string }) => {
      if (type === "read_memory_file") throw new Error("File not found");
      if (type === "write_memory_file" && body.content === "bad") {
        throw new Error(
          "Command failed: git commit -m Edit\nMemory validation blocked this commit. No files were committed.\n\nFix these problems:\nnewdir/a.md: missing required index newdir/MEMORY.md\n\nMove non-core detail out of root Markdown.",
        );
      }
      return {};
    });

    await expect(memory.writeMemoryFile("agent-1", "newdir/a.md", "bad")).rejects.toThrow(
      "Letta's memory rules blocked this change. newdir/a.md: missing required index newdir/MEMORY.md",
    );
    expect(sent().at(-1)).toEqual(["delete_memory_file", { agent_id: "agent-1", path: "newdir/a.md" }]);
  });

  it("puts the old content back when an edit is rejected", async () => {
    request.mockImplementation(async (type: string, body: { content?: string }) => {
      if (type === "read_memory_file") return { content: "original" };
      if (type === "write_memory_file" && body.content === "bad") {
        throw new Error("Command failed: git commit\nMemory validation failed:\n\nnotes.md: missing frontmatter (must start with ---)");
      }
      return {};
    });

    await expect(memory.writeMemoryFile("agent-1", "notes.md", "bad")).rejects.toThrow(
      "Letta's memory rules blocked this change. notes.md: missing frontmatter (must start with ---)",
    );
    expect(sent().at(-1)).toEqual([
      "write_memory_file",
      { agent_id: "agent-1", path: "notes.md", content: "original" },
    ]);
  });

  it("passes other failures through unchanged", async () => {
    request.mockImplementation(async (type: string) => {
      if (type === "read_memory_file") return { content: "original" };
      throw new Error("Lost the connection to Letta.");
    });
    await expect(memory.writeMemoryFile("agent-1", "notes.md", "x")).rejects.toThrow(
      "Lost the connection to Letta.",
    );
  });
});

describe("deleteMemoryFile", () => {
  it("deletes the file as a commit", async () => {
    request.mockImplementation(fileOnDisk("content"));
    await memory.deleteMemoryFile("agent-1", "notes.md");
    expect(sent().at(-1)).toEqual([
      "delete_memory_file",
      { agent_id: "agent-1", path: "notes.md", commit_message: "Delete notes.md in Alice Desktop" },
    ]);
  });

  it("treats removing a never-committed file as success", async () => {
    request.mockImplementation(async (type: string) => {
      if (type === "read_memory_file") return { content: "draft" };
      throw new Error("fatal: pathspec 'notes.md' did not match any files");
    });
    await expect(memory.deleteMemoryFile("agent-1", "notes.md")).resolves.toBeUndefined();
    expect(sent().filter(([type]) => type === "write_memory_file")).toEqual([]);
  });

  it("restores the file when the delete is rejected", async () => {
    request.mockImplementation(async (type: string) => {
      if (type === "read_memory_file") return { content: "keep me" };
      if (type === "delete_memory_file") {
        throw new Error("Memory validation blocked this commit.\n\nFix these problems:\nsystem/core.md: read-only file");
      }
      return {};
    });
    await expect(memory.deleteMemoryFile("agent-1", "system/core.md")).rejects.toThrow("read-only file");
    expect(sent().at(-1)).toEqual([
      "write_memory_file",
      { agent_id: "agent-1", path: "system/core.md", content: "keep me" },
    ]);
  });
});

describe("history", () => {
  it("lists a file's versions with parsed timestamps", async () => {
    request.mockResolvedValue({
      commits: [{ sha: "abc", message: "Edit notes.md", timestamp: "2026-01-02T03:04:05Z", author_name: "Agent" }],
    });
    expect(await memory.listMemoryHistory("agent-1", "notes.md")).toEqual([
      { sha: "abc", message: "Edit notes.md", timestamp: Date.UTC(2026, 0, 2, 3, 4, 5), author: "Agent" },
    ]);
    expect(request).toHaveBeenCalledWith("memory_history", { agent_id: "agent-1", file_path: "notes.md", limit: 50 });
  });

  it("omits file_path when fetching global history and honors custom limits", async () => {
    request.mockResolvedValue({
      commits: [{ sha: "def", message: "memory: update", timestamp: "2026-11-21T04:28:53+00:00", author_name: "Alice" }],
    });
    const commits = await memory.listMemoryHistory("agent-1", undefined, 120);
    expect(request).toHaveBeenCalledWith("memory_history", { agent_id: "agent-1", limit: 120 });
    expect(commits).toHaveLength(1);
  });

  it("fetches and caches up to 400 global activity commits per agent and returns raw fields", async () => {
    request.mockResolvedValue({
      commits: [
        { sha: "aaa", message: "skills: add pdf", timestamp: "2026-11-21T04:28:53+00:00", author_name: "Alice v1" },
      ],
    });
    const first = await memory.listMemoryActivity("agent-1");
    expect(request).toHaveBeenCalledWith("memory_history", { agent_id: "agent-1", limit: 400 });
    expect(first).toEqual([
      { sha: "aaa", message: "skills: add pdf", timestamp: "2026-11-21T04:28:53+00:00", author_name: "Alice v1" },
    ]);

    const second = await memory.listMemoryActivity("agent-1");
    expect(second).toBe(first);
    expect(request).toHaveBeenCalledTimes(1);

    await memory.listMemoryActivity("agent-1", true);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("reads commit diff via memory_commit_diff", async () => {
    request.mockResolvedValue({ sha: "aaa", diff: "+added line\n-removed line" });
    expect(await memory.readMemoryCommitDiff("agent-1", "aaa")).toBe("+added line\n-removed line");
    expect(request).toHaveBeenCalledWith("memory_commit_diff", { agent_id: "agent-1", sha: "aaa" });
  });
});

describe("readAgentAvatar", () => {
  it("reads profile.png from the MemFS root as a base64 PNG data URL", async () => {
    request.mockResolvedValue({ content: "iVBORw0KGgo=" });
    expect(await memory.readAgentAvatar("agent-1")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(request).toHaveBeenCalledWith("read_memory_file", {
      agent_id: "agent-1",
      path: "profile.png",
      encoding: "base64",
    });
  });

  it("returns null when profile.png does not exist", async () => {
    request.mockRejectedValue(new Error("File not found"));
    expect(await memory.readAgentAvatar("agent-1")).toBeNull();
  });
});
