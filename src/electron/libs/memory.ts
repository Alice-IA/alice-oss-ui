import type {
  MemoryActivityCommit,
  MemoryCommit,
  MemoryFile,
  MemoryGraph,
  MemoryGraphEdge,
  MemoryGraphNode,
  MemoryOverview,
} from "../types.js";
import { request, requestChunks } from "./control.js";

// Wire shapes from the app server protocol (protocol_v2 in @letta-ai/letta-code),
// declared here because the package's type export for them does not resolve
// under Node module resolution.
type ListMemoryReply = {
  type: string;
  done: boolean;
  memfs_enabled?: boolean;
  entries: Array<{
    relative_path: string;
    is_system: boolean;
    description: string | null;
    content: string;
    size: number;
    kind?: string;
    mime_type?: string | null;
  }>;
};

type MemoryHistoryReply = {
  type: string;
  commits: Array<{ sha: string; message: string; timestamp: string; author_name: string | null }>;
};

type MemoryCommitDiffReply = {
  type: string;
  sha?: string;
  diff: string | null;
};

type MemoryFileAtRefReply = { type: string; content: string | null };

type MemoryFileReply = { type: string; content: string | null };

const GLOBAL_HISTORY_LIMIT = 400;
const WIKILINK_RE = /\[\[([^\]\n]+)\]\]/g;

const graphCache = new Map<string, { signature: string; graph: MemoryGraph }>();
const activityCache = new Map<string, MemoryActivityCommit[]>();

export function clearMemoryCaches(): void {
  graphCache.clear();
  activityCache.clear();
}

function hashFilesSignature(files: MemoryFile[]): string {
  // Fast FNV-1a 32-bit digest over path, flags, size, and content so cached
  // wikilink parses stay valid without holding duplicate file bodies in memory.
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  for (const file of files) {
    const chunk = `${file.path}|${file.system ? 1 : 0}|${file.size}|${file.kind}|${file.content}\0`;
    for (let i = 0; i < chunk.length; i += 1) {
      const code = chunk.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + i;
      h2 = Math.imul(h2, 0x85ebca6b);
    }
  }
  return `${files.length}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

/** Internal runtime paths that are never user memory and must be excluded from the graph. */
export function isInternalMemoryPath(relativePath: string): boolean {
  const clean = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  return (
    clean === ".letta" ||
    clean.startsWith(".letta/") ||
    clean === "state" ||
    clean.startsWith("state/")
  );
}

/** Identify markdown entries from wire metadata without guessing. */
export function isMarkdownMemoryEntry(
  entry: Pick<MemoryFile, "path" | "kind" | "mimeType">,
): boolean {
  if (entry.kind === "markdown") return true;
  if (entry.kind && entry.kind !== "markdown") return false;
  if (entry.mimeType) return entry.mimeType.toLowerCase() === "text/markdown";
  return /\.md$/i.test(entry.path);
}

/**
 * Four-way region assignment for a memory node.
 * Returns `null` for internal paths (`.letta/**` and `state/**`), which are excluded entirely.
 * - Root-level markdown that is_system (or root markdown) -> "core"
 * - First path segment "skills" -> "skills"
 * - Non-markdown under a region's own `assets/` folder (e.g. reference/assets/**,
 *   reference/projects/assets/**) -> that region's first segment ("reference")
 * - Other non-markdown files (e.g. root profile.png) -> "assets"
 * - Everything else -> its first path segment (currently "reference")
 */
export function memoryNodeRegion(
  relativePath: string,
  isSystem: boolean,
  isMarkdown = true,
): string | null {
  const clean = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  if (!clean || isInternalMemoryPath(clean)) return null;

  const segments = clean.split("/").filter(Boolean);
  if (segments.length === 0) return null;

  if (segments.length === 1) {
    return isMarkdown ? "core" : "assets";
  }

  const first = segments[0]!;
  if (first === "skills") return "skills";
  if (isMarkdown && isSystem && first === "system") return "core";

  if (!isMarkdown) {
    // Attachments under a region's own `assets/` folder stay attributed to that region.
    const parentFolders = segments.slice(1, -1);
    if (parentFolders.includes("assets")) {
      return first;
    }
    return "assets";
  }

  return first;
}

/** Readable node label that preserves index identity (MEMORY.md), skill folder names, and asset extensions. */
export function memoryNodeLabel(relativePath: string): string {
  const clean = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const parts = clean.split("/").filter(Boolean);
  const name = parts[parts.length - 1] ?? clean;
  if (name === "MEMORY.md") return clean;
  if (name === "SKILL.md" && parts.length >= 2) return parts[parts.length - 2]!;
  return name.replace(/\.md$/i, "");
}

/** Extract raw `[[...]]` wikilink targets from markdown content. */
export function extractWikilinks(content: string): string[] {
  if (!content) return [];
  const targets: string[] = [];
  WIKILINK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = WIKILINK_RE.exec(content)) !== null) {
    const raw = match[1]?.split("|")[0]?.split("#")[0]?.trim() ?? "";
    if (raw) targets.push(raw);
  }
  return targets;
}

/**
 * Resolve a raw wikilink target against real memory paths.
 * Supports aliases with/without `.md` suffix and with/without a leading `/`,
 * as well as directory-relative links when not rooted. Returns null for dead
 * links or self-links.
 */
export function resolveWikilink(
  rawTarget: string,
  sourcePath: string,
  existingPaths: ReadonlySet<string>,
): string | null {
  const trimmed = rawTarget.trim().replace(/\\/g, "/");
  if (!trimmed) return null;
  const rooted = trimmed.startsWith("/");
  const candidate = trimmed.replace(/^\/+/, "").replace(/^\.\//, "");
  if (!candidate) return null;

  const tryMatch = (path: string): string | null => {
    if (existingPaths.has(path)) return path;
    if (!path.endsWith(".md") && existingPaths.has(`${path}.md`)) return `${path}.md`;
    return null;
  };

  let resolved = tryMatch(candidate);
  if (!resolved && !rooted) {
    const slash = sourcePath.lastIndexOf("/");
    if (slash > 0) {
      const dir = sourcePath.slice(0, slash);
      resolved = tryMatch(`${dir}/${candidate}`);
    }
  }

  if (!resolved || resolved === sourcePath) return null;
  return resolved;
}

/** Build the graph model from memory files, excluding internal `.letta/**` and `state/**` paths. */
export function buildMemoryGraph(files: MemoryFile[]): MemoryGraph {
  const classified: Array<{ file: MemoryFile; region: string; isMarkdown: boolean }> = [];
  for (const file of files) {
    const isMarkdown = isMarkdownMemoryEntry(file);
    const region = memoryNodeRegion(file.path, file.system, isMarkdown);
    if (region === null) continue;
    classified.push({ file, region, isMarkdown });
  }

  const existingPaths = new Set(classified.map((item) => item.file.path));

  const edges: MemoryGraphEdge[] = [];
  const seenEdges = new Set<string>();
  const linkCounts = new Map<string, number>();

  for (const { file, isMarkdown } of classified) {
    if (!isMarkdown || !file.content) continue;
    const rawLinks = extractWikilinks(file.content);
    for (const raw of rawLinks) {
      const target = resolveWikilink(raw, file.path, existingPaths);
      if (!target) continue;
      const edgeKey = `${file.path}\0${target}`;
      if (seenEdges.has(edgeKey)) continue;
      seenEdges.add(edgeKey);
      edges.push({ source: file.path, target, kind: "link" });
      linkCounts.set(file.path, (linkCounts.get(file.path) ?? 0) + 1);
      linkCounts.set(target, (linkCounts.get(target) ?? 0) + 1);
    }
  }

  const nodes: MemoryGraphNode[] = classified.map(({ file, region }) => ({
    path: file.path,
    label: memoryNodeLabel(file.path),
    region,
    size: file.size,
    isSystem: file.system,
    linkCount: linkCounts.get(file.path) ?? 0,
  }));

  return { nodes, edges };
}

/**
 * An agent's memory: a git-backed folder of files (MemFS) that the agent reads
 * and maintains. Every write here is a commit, so history is always available.
 */

export async function listMemory(agentId: string): Promise<MemoryOverview> {
  const chunks = await requestChunks<ListMemoryReply>("list_memory", {
    agent_id: agentId,
  });
  const files: MemoryFile[] = chunks
    .flatMap((chunk) => chunk.entries)
    .map((entry) => {
      const kind =
        entry.kind ??
        (entry.mime_type && entry.mime_type.toLowerCase() !== "text/markdown"
          ? "other"
          : /\.md$/i.test(entry.relative_path)
            ? "markdown"
            : "other");
      return {
        path: entry.relative_path,
        system: entry.is_system,
        description: entry.description,
        // The body without its header. Image/binary bytes are not sent to the UI.
        content: kind === "markdown" ? entry.content : "",
        size: entry.size,
        kind,
        ...(entry.mime_type !== undefined ? { mimeType: entry.mime_type } : {}),
      };
    })
    .sort((a, b) => a.path.localeCompare(b.path));

  const signature = hashFilesSignature(files);
  const cached = graphCache.get(agentId);
  let graph: MemoryGraph;
  if (cached && cached.signature === signature) {
    graph = cached.graph;
  } else {
    graph = buildMemoryGraph(files);
    graphCache.set(agentId, { signature, graph });
  }

  return { enabled: chunks[0]?.memfs_enabled !== false, files, graph };
}

/**
 * The runtime checks every commit against its memory rules (a header on each
 * file, a MEMORY.md index in each folder, size limits, read-only files). Its
 * error is the raw git output; keep only the part that says what to fix.
 */
function describeMemoryError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  const start = message.indexOf("Memory validation");
  if (start < 0) return new Error(message);

  const detail = message.slice(start);
  const problems = (
    detail.split("Fix these problems:")[1] ?? detail.replace(/^Memory validation failed:/, "")
  )
    .trim()
    // The problem list ends at the first blank line; advice for the agent follows.
    .split(/\n\s*\n/)[0]
    ?.trim();
  return new Error(`Letta's memory rules blocked this change. ${problems}`);
}

async function readCurrent(
  agentId: string,
  path: string,
  encoding?: "utf8" | "base64",
): Promise<string | null> {
  try {
    const reply = await request<MemoryFileReply>("read_memory_file", {
      agent_id: agentId,
      path,
      ...(encoding === "base64" ? { encoding: "base64" } : {}),
    });
    return reply.content;
  } catch {
    return null;
  }
}

/**
 * The whole file, including its header. `listMemory` returns only the body, so
 * this is what an editor must load and save.
 */
export async function readMemoryFile(agentId: string, path: string): Promise<string> {
  const reply = await request<MemoryFileReply>("read_memory_file", { agent_id: agentId, path });
  return reply.content ?? "";
}

/**
 * Read `profile.png` from the agent's MemFS root as a base64 data URL, or
 * null when absent or unreadable. Read-only: never converts or writes images.
 */
export async function readAgentAvatar(agentId: string): Promise<string | null> {
  try {
    const reply = await request<MemoryFileReply>("read_memory_file", {
      agent_id: agentId,
      path: "profile.png",
      encoding: "base64",
    });
    if (!reply.content) return null;
    return `data:image/png;base64,${reply.content}`;
  } catch {
    return null;
  }
}

export async function writeMemoryFile(
  agentId: string,
  rawPath: string,
  content: string,
  options?: { encoding?: "utf8" | "base64" },
): Promise<void> {
  const path = rawPath.trim();
  const encoding = options?.encoding === "base64" ? "base64" : undefined;
  const previous = await readCurrent(agentId, path, encoding);
  try {
    await request("write_memory_file", {
      agent_id: agentId,
      path,
      content,
      ...(encoding ? { encoding } : {}),
      commit_message: `Edit ${path} in Alice Desktop`,
    });
    graphCache.delete(agentId);
    activityCache.delete(agentId);
  } catch (error) {
    // A rejected commit leaves the change in the working tree, where it would
    // ride along with the agent's next commit. Put the file back as it was.
    await (
      previous === null
        ? request("delete_memory_file", { agent_id: agentId, path })
        : request("write_memory_file", {
            agent_id: agentId,
            path,
            content: previous,
            ...(encoding ? { encoding } : {}),
          })
    ).catch(() => undefined);
    throw describeMemoryError(error);
  }
}

export async function deleteMemoryFile(agentId: string, path: string): Promise<void> {
  const previous = await readCurrent(agentId, path);
  try {
    await request("delete_memory_file", {
      agent_id: agentId,
      path,
      commit_message: `Delete ${path} in Alice Desktop`,
    });
    graphCache.delete(agentId);
    activityCache.delete(agentId);
  } catch (error) {
    // A file that was never committed is removed from disk, but then there is
    // nothing for git to record. The delete itself succeeded.
    if (/did not match any files/.test(String(error))) return;
    if (previous !== null) {
      await request("write_memory_file", { agent_id: agentId, path, content: previous }).catch(
        () => undefined,
      );
    }
    throw describeMemoryError(error);
  }
}

export async function listMemoryHistory(
  agentId: string,
  path?: string,
  limit = 50,
): Promise<MemoryCommit[]> {
  const reply = await request<MemoryHistoryReply>("memory_history", {
    agent_id: agentId,
    ...(path ? { file_path: path } : {}),
    limit,
  });
  return reply.commits.map((commit) => ({
    sha: commit.sha,
    message: commit.message,
    timestamp: Date.parse(commit.timestamp) || 0,
    author: commit.author_name,
  }));
}

/**
 * Global memory commit history for an agent (up to 400 commits, enough for the
 * 26-week activity grid), cached per agent until invalidated or force-refreshed.
 * Omits `file_path` so the server returns repo-wide history in one call.
 */
export async function listMemoryActivity(
  agentId: string,
  forceRefresh = false,
): Promise<MemoryActivityCommit[]> {
  if (!forceRefresh) {
    const cached = activityCache.get(agentId);
    if (cached) return cached;
  }
  const reply = await request<MemoryHistoryReply>("memory_history", {
    agent_id: agentId,
    limit: GLOBAL_HISTORY_LIMIT,
  });
  const commits: MemoryActivityCommit[] = reply.commits.map((commit) => ({
    sha: commit.sha,
    message: commit.message,
    timestamp: commit.timestamp,
    author_name: commit.author_name,
  }));
  activityCache.set(agentId, commits);
  return commits;
}

export async function readMemoryCommitDiff(agentId: string, sha: string): Promise<string> {
  const reply = await request<MemoryCommitDiffReply>("memory_commit_diff", {
    agent_id: agentId,
    sha,
  });
  return reply.diff ?? "";
}

export async function readMemoryFileAt(agentId: string, path: string, sha: string): Promise<string> {
  const reply = await request<MemoryFileAtRefReply>("memory_file_at_ref", {
    agent_id: agentId,
    file_path: path,
    ref: sha,
  });
  return reply.content ?? "";
}
