import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
  AvailableSkill,
  CollectionSkill,
  InstalledSkill,
  SkillCollectionResult,
  SkillInstallResult,
  SkillSource,
} from "../types.js";
import { getLastDeviceStatus, onDeviceStatus, request } from "./control.js";
import { deleteMemoryFile, listMemory, readMemoryFile, writeMemoryFile } from "./memory.js";

const VALID_SOURCES = new Set<SkillSource>(["bundled", "global", "agent", "project"]);
const SKILL_PATH_RE = /^skills\/([^/]+)\/SKILL\.md$/;
const COLLECTION_SKILL_MD_RE = /^(letta|tools|meta)\/([^/]+)\/SKILL\.md$/;

const GITHUB_API_BASE = "https://api.github.com";
const GITHUB_RAW_BASE = "https://raw.githubusercontent.com";
const COLLECTION_OWNER = "letta-ai";
const COLLECTION_REPO = "skills";
const COLLECTION_BRANCH = "main";
const COLLECTION_CACHE_TTL_MS = 5 * 60 * 1000;
const COLLECTION_FETCH_CONCURRENCY = 10;

export const MAX_SKILL_FILES = 200;
export const MAX_SKILL_BYTES = 20 * 1024 * 1024;

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".pdf",
  ".zip",
  ".gz",
  ".tar",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".mp3",
  ".mp4",
  ".wav",
  ".webm",
]);

type SkillCommandReply = {
  type: string;
  request_id?: string;
  success?: boolean;
  skill_name?: string;
  /** Runtime 0.34.6 sends `name` alongside or instead of `skill_name`. */
  name?: string;
  error?: string;
};

type SyncReply = {
  type: string;
  request_id?: string;
  success?: boolean;
  error?: string;
};

type GitHubContentEntry = {
  name: string;
  path: string;
  type: "file" | "dir" | "symlink" | "submodule" | string;
  size?: number;
  download_url?: string | null;
};

type GitHubTreeResponse = {
  truncated?: boolean;
  tree?: Array<{
    path: string;
    type: string;
    size?: number;
  }>;
};

export type ParsedGitHubSkillUrl =
  | { kind: "repo"; owner: string; repo: string }
  | { kind: "tree"; owner: string; repo: string; treeSegments: string[] };

export type SkillInstallProgress = {
  installId: string;
  phase: "fetching" | "writing";
  completed: number;
  total: number;
  skillName?: string;
};

const activeInstalls = new Map<string, AbortController>();
let collectionCache: { items: CollectionSkill[]; fetchedAt: number } | null = null;

/** Clear the in-memory collection cache (used by tests). */
export function resetSkillCollectionCache(): void {
  collectionCache = null;
}

/** Extract `<name>` from `skills/<name>/SKILL.md`, or null if the path is not a skill entrypoint. */
export function extractSkillFolder(path: string): string | null {
  const match = SKILL_PATH_RE.exec(path);
  return match?.[1] ?? null;
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

/**
 * Parse YAML frontmatter for `name`, `description`, and optional `needs_setup`,
 * falling back to `fallbackName` and the first non-empty body line when absent.
 */
export function parseSkillFrontmatter(
  content: string,
  fallbackName: string,
): { name: string; description: string; body: string; needsSetup?: boolean } {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  let frontmatter = "";
  let body = normalized;

  if (normalized.startsWith("---\n")) {
    const closeIdx = normalized.indexOf("\n---", 4);
    if (closeIdx !== -1) {
      const afterClose = normalized.slice(closeIdx + 4);
      if (afterClose === "" || afterClose.startsWith("\n")) {
        frontmatter = normalized.slice(4, closeIdx);
        body = afterClose.replace(/^\n+/, "");
      }
    }
  }

  let parsedName = "";
  let parsedDescription = "";
  let needsSetup = false;

  if (frontmatter) {
    const lines = frontmatter.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const match = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(line);
      if (!match) continue;
      const key = match[1];
      const rawValue = match[2] ?? "";
      let value: string;
      if (rawValue === ">" || rawValue === ">-" || rawValue === "|" || rawValue === "|-") {
        const blockLines: string[] = [];
        while (i + 1 < lines.length && /^[ \t]+/.test(lines[i + 1]!)) {
          i += 1;
          blockLines.push(lines[i]!.trim());
        }
        value = blockLines.join(" ").trim();
      } else {
        value = unquoteYaml(rawValue);
      }
      if (key === "name" && value) parsedName = value;
      if (key === "description" && value) parsedDescription = value;
      if (
        (key === "needs_setup" || key === "needs-setup" || key === "needsSetup") &&
        value.toLowerCase() === "true"
      ) {
        needsSetup = true;
      }
    }
  }

  const firstBodyLine =
    body
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? "";

  return {
    name: parsedName || fallbackName,
    description: parsedDescription || firstBodyLine,
    body,
    ...(needsSetup ? { needsSetup: true } : {}),
  };
}

/** Derive a safe single-segment MemFS folder name from SKILL.md frontmatter `name`, falling back to `fallbackFolder`. */
export function deriveSkillFolderName(
  frontmatterName: string | undefined,
  fallbackFolder: string,
): string {
  const candidates = [frontmatterName ?? "", fallbackFolder];
  for (const raw of candidates) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^[A-Za-z0-9._-]+$/.test(trimmed) && trimmed !== "." && trimmed !== "..") {
      return trimmed;
    }
    const slug = trimmed
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^[.-]+|[.-]+$/g, "");
    if (slug && slug !== "." && slug !== "..") {
      return slug;
    }
  }
  return "skill";
}

function isSafeSegment(segment: string): boolean {
  return Boolean(segment) && segment !== "." && segment !== ".." && !/[\\/]/.test(segment);
}

function getLocalMemfsSkillDirs(agentId: string, folder: string): string[] {
  if (!isSafeSegment(agentId) || !isSafeSegment(folder)) return [];
  const home = homedir();
  const localBackendDir =
    process.env.LETTA_LOCAL_BACKEND_DIR?.trim() || join(home, ".letta", "lc-local-backend");
  const candidates = [
    join(localBackendDir, "memfs", agentId, "memory", "skills", folder),
    join(home, ".letta", "agents", agentId, "memory", "skills", folder),
  ];
  return candidates.filter((dir) => {
    try {
      return existsSync(dir) && statSync(dir).isDirectory();
    } catch {
      return false;
    }
  });
}

function walkLocalSkillFiles(rootDir: string, prefix: string): string[] {
  const results: string[] = [];
  const stack: Array<{ absDir: string; relPrefix: string }> = [{ absDir: rootDir, relPrefix: prefix }];
  while (stack.length > 0) {
    const current = stack.pop()!;
    let entries;
    try {
      entries = readdirSync(current.absDir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === ".git") continue;
      const absPath = join(current.absDir, entry.name);
      const relPath = `${current.relPrefix}/${entry.name}`;
      if (entry.isDirectory()) {
        stack.push({ absDir: absPath, relPrefix: relPath });
      } else if (entry.isFile()) {
        results.push(relPath);
      }
    }
  }
  return results;
}

function collectSkillFolderFiles(
  agentId: string,
  folder: string,
  overviewFiles: Array<{ path: string }>,
): string[] {
  const prefix = `skills/${folder}/`;
  const paths = new Set<string>();
  for (const file of overviewFiles) {
    if (file.path === `${prefix}SKILL.md` || file.path.startsWith(prefix)) {
      paths.add(file.path);
    }
  }
  for (const dir of getLocalMemfsSkillDirs(agentId, folder)) {
    for (const filePath of walkLocalSkillFiles(dir, `skills/${folder}`)) {
      paths.add(filePath);
    }
  }
  return [...paths].sort((a, b) => a.localeCompare(b));
}

/** List skills installed in the agent's MemFS (`skills/<name>/SKILL.md`). */
export async function listSkills(agentId: string): Promise<InstalledSkill[]> {
  const overview = await listMemory(agentId);
  if (!overview.enabled) return [];

  const entries = overview.files.filter(
    (file) => file.kind !== "image" && extractSkillFolder(file.path) !== null,
  );

  const skills = await Promise.all(
    entries.map(async (entry): Promise<InstalledSkill> => {
      const folder = extractSkillFolder(entry.path)!;
      const content = await readMemoryFile(agentId, entry.path);
      const parsed = parseSkillFrontmatter(content, folder);
      const fileCount = collectSkillFolderFiles(agentId, folder, overview.files).length;
      return {
        name: parsed.name,
        description: parsed.description || entry.description || "",
        path: entry.path,
        size: entry.size,
        fileCount,
        ...(parsed.needsSetup ? { needsSetup: true } : {}),
      };
    }),
  );

  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Delete all files in an installed skill's MemFS folder (`skills/<name>/`).
 * The app-server `delete_memory_file` command unlinks a single file at a time,
 * so we enumerate every file in the folder (via MemFS overview and local checkout)
 * and delete them individually, then prune any empty local directory skeleton.
 */
export async function deleteSkill(agentId: string, skillPath: string): Promise<void> {
  const folder = extractSkillFolder(skillPath);
  if (!folder) {
    await deleteMemoryFile(agentId, skillPath);
    return;
  }
  const overview = await listMemory(agentId);
  const targets = collectSkillFolderFiles(agentId, folder, overview.files);
  const paths = targets.length > 0 ? targets : [skillPath];
  for (const path of paths) {
    await deleteMemoryFile(agentId, path);
  }
  for (const dir of getLocalMemfsSkillDirs(agentId, folder)) {
    if (walkLocalSkillFiles(dir, `skills/${folder}`).length === 0) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

/** Parse and validate a plain `https://github.com/...` repo or `/tree/<branch>/<path>` URL. */
export function parseGitHubSkillUrl(rawUrl: string): ParsedGitHubSkillUrl {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Enter a GitHub URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Only plain https://github.com URLs are supported.");
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.hostname.toLowerCase() !== "github.com" ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error("Only plain https://github.com URLs are supported.");
  }

  // Reject dot-segments before URL normalization collapses them.
  const afterHost = trimmed.slice("https://github.com".length);
  if (/\/\.{1,2}(\/|$)/.test(afterHost)) {
    throw new Error("Invalid path segment in GitHub URL.");
  }

  const rawSegments = parsed.pathname.split("/").filter((segment) => segment.length > 0);
  if (rawSegments.length < 2) {
    throw new Error("Enter a GitHub repository or folder URL (https://github.com/owner/repo).");
  }

  const owner = rawSegments[0]!;
  let repo = rawSegments[1]!;
  if (rawSegments.length === 2) {
    repo = repo.replace(/\.git$/i, "");
  }
  if (!/^[A-Za-z0-9._-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(repo) || owner === ".." || repo === "..") {
    throw new Error("Invalid GitHub owner or repository name.");
  }

  if (rawSegments.length === 2) {
    return { kind: "repo", owner, repo };
  }

  if (rawSegments[2] !== "tree" || rawSegments.length < 4) {
    throw new Error("Use a GitHub repository URL or a /tree/<branch>/<path> folder URL.");
  }

  const treeSegments = rawSegments.slice(3).map((segment) => {
    let decoded: string;
    try {
      decoded = decodeURIComponent(segment);
    } catch {
      throw new Error("Invalid path segment in GitHub URL.");
    }
    if (!decoded || decoded === "." || decoded === ".." || /[\\/]/.test(decoded)) {
      throw new Error("Invalid path segment in GitHub URL.");
    }
    return decoded;
  });

  return { kind: "tree", owner, repo, treeSegments };
}

function encodeGitHubPath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function buildRawGitHubUrl(owner: string, repo: string, branch: string, filePath: string): string {
  return `${GITHUB_RAW_BASE}/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/${encodeGitHubPath(branch)}/${encodeGitHubPath(filePath)}`;
}

async function githubFetchJson<T>(
  url: string,
  signal?: AbortSignal,
): Promise<{ status: number; data: T | null }> {
  const response = await fetch(url, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "alice-oss-ui",
    },
    signal,
  });

  if (response.status === 404) {
    return { status: 404, data: null };
  }

  if (response.status === 403 || response.status === 429) {
    const remaining = response.headers.get("x-ratelimit-remaining");
    if (remaining === "0" || response.status === 429) {
      throw new Error("GitHub API rate limit exceeded. Please try again later.");
    }
    throw new Error(`GitHub refused access (${response.status}).`);
  }

  if (!response.ok) {
    throw new Error(`GitHub request failed (${response.status}).`);
  }

  const data = (await response.json()) as T;
  return { status: response.status, data };
}

async function resolveGitHubRootFolder(
  parsed: ParsedGitHubSkillUrl,
  signal?: AbortSignal,
): Promise<{
  owner: string;
  repo: string;
  branch: string;
  subpath: string;
  fallbackFolderName: string;
  entries: GitHubContentEntry[];
}> {
  if (parsed.kind === "repo") {
    const repoResult = await githubFetchJson<{ default_branch?: string }>(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}`,
      signal,
    );
    if (repoResult.status === 404 || !repoResult.data) {
      throw new Error("GitHub repository not found or private.");
    }
    const branch = repoResult.data.default_branch?.trim() || "main";
    const contentsResult = await githubFetchJson<GitHubContentEntry[] | GitHubContentEntry>(
      `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents?ref=${encodeURIComponent(branch)}`,
      signal,
    );
    if (!Array.isArray(contentsResult.data)) {
      throw new Error("The GitHub URL must point to a folder containing a SKILL.md.");
    }
    return {
      owner: parsed.owner,
      repo: parsed.repo,
      branch,
      subpath: "",
      fallbackFolderName: parsed.repo,
      entries: contentsResult.data,
    };
  }

  // Follow a branch name that contains slashes by matching the longest prefix that resolves.
  for (let splitIdx = parsed.treeSegments.length; splitIdx >= 1; splitIdx -= 1) {
    const branch = parsed.treeSegments.slice(0, splitIdx).join("/");
    const subpath = parsed.treeSegments.slice(splitIdx).join("/");
    const encodedPath = subpath ? `/${encodeGitHubPath(subpath)}` : "";
    const contentsUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(parsed.owner)}/${encodeURIComponent(parsed.repo)}/contents${encodedPath}?ref=${encodeURIComponent(branch)}`;
    const result = await githubFetchJson<GitHubContentEntry[] | GitHubContentEntry>(
      contentsUrl,
      signal,
    );
    if (result.status === 404 || !result.data) {
      continue;
    }
    if (!Array.isArray(result.data)) {
      throw new Error("The GitHub URL must point to a folder containing a SKILL.md, not a file.");
    }
    return {
      owner: parsed.owner,
      repo: parsed.repo,
      branch,
      subpath,
      fallbackFolderName: subpath
        ? parsed.treeSegments[parsed.treeSegments.length - 1]!
        : parsed.repo,
      entries: result.data,
    };
  }

  throw new Error("GitHub folder or branch not found.");
}

type CollectedGitHubFile = {
  relativePath: string;
  downloadUrl: string;
  size: number;
};

async function collectGitHubFolderFiles(
  owner: string,
  repo: string,
  branch: string,
  rootEntries: GitHubContentEntry[],
  signal?: AbortSignal,
): Promise<CollectedGitHubFile[]> {
  const hasRootSkillMd = rootEntries.some(
    (entry) => entry.type === "file" && entry.name === "SKILL.md",
  );
  if (!hasRootSkillMd) {
    throw new Error("This folder does not have a SKILL.md at its root.");
  }

  const files: CollectedGitHubFile[] = [];
  let totalBytes = 0;
  const queue: Array<{ entries: GitHubContentEntry[]; prefix: string }> = [
    { entries: rootEntries, prefix: "" },
  ];

  while (queue.length > 0) {
    if (signal?.aborted) {
      throw new DOMException("Installation cancelled.", "AbortError");
    }
    const current = queue.shift()!;
    for (const entry of current.entries) {
      if (!isSafeSegment(entry.name)) continue;
      if (entry.name === ".git") continue;
      const relativePath = current.prefix ? `${current.prefix}/${entry.name}` : entry.name;

      if (entry.type === "file") {
        const size = typeof entry.size === "number" ? entry.size : 0;
        totalBytes += size;
        if (files.length + 1 > MAX_SKILL_FILES || totalBytes > MAX_SKILL_BYTES) {
          throw new Error(
            `Skill exceeds the safety limit (maximum ${MAX_SKILL_FILES} files or ${Math.round(MAX_SKILL_BYTES / (1024 * 1024))} MB).`,
          );
        }
        const downloadUrl =
          entry.download_url || buildRawGitHubUrl(owner, repo, branch, entry.path);
        files.push({ relativePath, downloadUrl, size });
      } else if (entry.type === "dir") {
        const subUrl = `${GITHUB_API_BASE}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${encodeGitHubPath(entry.path)}?ref=${encodeURIComponent(branch)}`;
        const subResult = await githubFetchJson<GitHubContentEntry[] | GitHubContentEntry>(
          subUrl,
          signal,
        );
        if (Array.isArray(subResult.data)) {
          queue.push({ entries: subResult.data, prefix: relativePath });
        }
      }
    }
  }

  // Write SKILL.md last or first? Write SKILL.md first after validation, keep deterministic order.
  return files.sort((a, b) => {
    if (a.relativePath === "SKILL.md") return -1;
    if (b.relativePath === "SKILL.md") return 1;
    return a.relativePath.localeCompare(b.relativePath);
  });
}

async function fetchRawBytes(url: string, signal?: AbortSignal): Promise<Uint8Array> {
  const response = await fetch(url, {
    headers: { "User-Agent": "alice-oss-ui" },
    signal,
  });
  if (!response.ok) {
    throw new Error(`Failed to fetch ${url} (${response.status}).`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

function encodeFileForMemfs(
  relativePath: string,
  bytes: Uint8Array,
): { content: string; encoding: "utf8" | "base64" } {
  const dot = relativePath.lastIndexOf(".");
  const ext = dot >= 0 ? relativePath.slice(dot).toLowerCase() : "";
  if (!BINARY_EXTENSIONS.has(ext) && !bytes.includes(0)) {
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return { content: text, encoding: "utf8" };
    } catch {
      // Fall through to base64
    }
  }
  return {
    content: Buffer.from(bytes).toString("base64"),
    encoding: "base64",
  };
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

export function cancelSkillInstall(installId: string): void {
  activeInstalls.get(installId)?.abort();
}

/**
 * Install a skill folder from a plain `https://github.com/...` URL into the
 * agent's MemFS (`skills/<skill-name>/`), preserving all relative paths.
 */
export async function installSkillFromGitHub(
  input: {
    agentId: string;
    url: string;
    installId: string;
    overwrite?: boolean;
  },
  onProgress?: (progress: SkillInstallProgress) => void,
): Promise<SkillInstallResult> {
  const parsedUrl = parseGitHubSkillUrl(input.url);
  const controller = new AbortController();
  activeInstalls.set(input.installId, controller);

  const writtenPaths: string[] = [];

  try {
    const resolved = await resolveGitHubRootFolder(parsedUrl, controller.signal);
    const files = await collectGitHubFolderFiles(
      resolved.owner,
      resolved.repo,
      resolved.branch,
      resolved.entries,
      controller.signal,
    );

    const skillMdFile = files.find((file) => file.relativePath === "SKILL.md");
    if (!skillMdFile) {
      throw new Error("This folder does not have a SKILL.md at its root.");
    }

    const skillMdBytes = await fetchRawBytes(skillMdFile.downloadUrl, controller.signal);
    if (skillMdBytes.byteLength > MAX_SKILL_BYTES) {
      throw new Error(
        `Skill exceeds the safety limit (maximum ${Math.round(MAX_SKILL_BYTES / (1024 * 1024))} MB).`,
      );
    }

    const skillMdText = new TextDecoder("utf-8").decode(skillMdBytes);
    const parsedMeta = parseSkillFrontmatter(skillMdText, resolved.fallbackFolderName);
    const folder = deriveSkillFolderName(parsedMeta.name, resolved.fallbackFolderName);

    const existingSkills = await listSkills(input.agentId);
    const conflict = existingSkills.find(
      (existing) =>
        extractSkillFolder(existing.path)?.toLowerCase() === folder.toLowerCase() ||
        existing.name.trim().toLowerCase() === parsedMeta.name.trim().toLowerCase(),
    );

    if (conflict && !input.overwrite) {
      return {
        status: "conflict",
        skillName: parsedMeta.name,
        folder,
        existingPath: conflict.path,
      };
    }

    if (conflict && input.overwrite) {
      await deleteSkill(input.agentId, conflict.path);
    }

    const total = files.length;
    onProgress?.({
      installId: input.installId,
      phase: "writing",
      completed: 0,
      total,
      skillName: parsedMeta.name,
    });

    let downloadedBytes = skillMdBytes.byteLength;

    for (let i = 0; i < files.length; i++) {
      if (controller.signal.aborted) {
        throw new DOMException("Installation cancelled.", "AbortError");
      }
      const file = files[i]!;
      const bytes =
        file.relativePath === "SKILL.md"
          ? skillMdBytes
          : await fetchRawBytes(file.downloadUrl, controller.signal);

      if (file.relativePath !== "SKILL.md") {
        downloadedBytes += bytes.byteLength;
        if (downloadedBytes > MAX_SKILL_BYTES) {
          throw new Error(
            `Skill exceeds the safety limit (maximum ${Math.round(MAX_SKILL_BYTES / (1024 * 1024))} MB).`,
          );
        }
      }

      const targetPath = `skills/${folder}/${file.relativePath}`;
      const encoded = encodeFileForMemfs(file.relativePath, bytes);
      await writeMemoryFile(input.agentId, targetPath, encoded.content, {
        encoding: encoded.encoding,
      });
      writtenPaths.push(targetPath);

      onProgress?.({
        installId: input.installId,
        phase: "writing",
        completed: i + 1,
        total,
        skillName: parsedMeta.name,
      });
    }

    return {
      status: "installed",
      skillName: parsedMeta.name,
      folder,
      fileCount: files.length,
    };
  } catch (error) {
    if (writtenPaths.length > 0 && !input.overwrite) {
      for (const path of writtenPaths) {
        await deleteMemoryFile(input.agentId, path).catch(() => undefined);
      }
    }
    if (isAbortError(error) || controller.signal.aborted) {
      return { status: "cancelled" };
    }
    throw error;
  } finally {
    activeInstalls.delete(input.installId);
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(limit, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const current = nextIndex++;
        results[current] = await fn(items[current]!);
      }
    }),
  );
  return results;
}

/**
 * Fetch the live public Letta skills collection from `github.com/letta-ai/skills`.
 * Cached in memory for the session with a short TTL; on network failure, returns
 * any previously cached items alongside the error message.
 */
export async function listSkillCollection(forceRefresh = false): Promise<SkillCollectionResult> {
  if (
    !forceRefresh &&
    collectionCache &&
    Date.now() - collectionCache.fetchedAt < COLLECTION_CACHE_TTL_MS
  ) {
    return { items: collectionCache.items, error: null };
  }

  try {
    const treeUrl = `${GITHUB_API_BASE}/repos/${COLLECTION_OWNER}/${COLLECTION_REPO}/git/trees/${COLLECTION_BRANCH}?recursive=1`;
    const treeResult = await githubFetchJson<GitHubTreeResponse>(treeUrl);
    if (treeResult.status === 404 || !treeResult.data || !Array.isArray(treeResult.data.tree)) {
      throw new Error("Could not load the Letta skills collection.");
    }

    const fileCounts = new Map<string, number>();
    const skillEntries: Array<{ category: string; folderName: string; skillMdPath: string }> = [];

    for (const node of treeResult.data.tree) {
      if (node.type !== "blob") continue;
      const skillMatch = COLLECTION_SKILL_MD_RE.exec(node.path);
      if (skillMatch) {
        skillEntries.push({
          category: skillMatch[1]!,
          folderName: skillMatch[2]!,
          skillMdPath: node.path,
        });
      }
      const parts = node.path.split("/");
      if (parts.length >= 3 && (parts[0] === "letta" || parts[0] === "tools" || parts[0] === "meta")) {
        const key = `${parts[0]}/${parts[1]}`;
        fileCounts.set(key, (fileCounts.get(key) ?? 0) + 1);
      }
    }

    const items = await mapWithConcurrency(
      skillEntries,
      COLLECTION_FETCH_CONCURRENCY,
      async (entry): Promise<CollectionSkill> => {
        const rawUrl = buildRawGitHubUrl(
          COLLECTION_OWNER,
          COLLECTION_REPO,
          COLLECTION_BRANCH,
          entry.skillMdPath,
        );
        const bytes = await fetchRawBytes(rawUrl);
        const markdown = new TextDecoder("utf-8").decode(bytes);
        const parsed = parseSkillFrontmatter(markdown, entry.folderName);
        const repoPath = `${entry.category}/${entry.folderName}`;
        return {
          id: repoPath,
          category: entry.category,
          folderName: entry.folderName,
          repoPath,
          url: `https://github.com/${COLLECTION_OWNER}/${COLLECTION_REPO}/tree/${COLLECTION_BRANCH}/${repoPath}`,
          name: parsed.name,
          description: parsed.description,
          fileCount: fileCounts.get(repoPath) ?? 1,
          ...(parsed.needsSetup ? { needsSetup: true } : {}),
        };
      },
    );

    items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    collectionCache = { items, fetchedAt: Date.now() };
    return { items, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      items: collectionCache?.items ?? [],
      error: message,
    };
  }
}

function toAvailableSkills(raw: unknown): AvailableSkill[] {
  if (!Array.isArray(raw)) return [];
  const list: AvailableSkill[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const source = record.source;
    if (
      typeof record.id !== "string" ||
      typeof record.name !== "string" ||
      typeof record.description !== "string" ||
      typeof record.path !== "string" ||
      typeof source !== "string" ||
      !VALID_SOURCES.has(source as SkillSource)
    ) {
      continue;
    }
    list.push({
      id: record.id,
      name: record.name,
      description: record.description,
      path: record.path,
      source: source as SkillSource,
    });
  }
  return list;
}

export function getAvailableSkills(): AvailableSkill[] {
  return toAvailableSkills(getLastDeviceStatus()?.current_available_skills);
}

export function subscribeAvailableSkills(
  listener: (skills: AvailableSkill[]) => void,
): () => void {
  return onDeviceStatus((status) => {
    listener(toAvailableSkills(status?.current_available_skills));
  });
}

export async function syncDeviceStatus(input?: {
  agentId?: string | null;
  conversationId?: string | null;
}): Promise<AvailableSkill[]> {
  await request<SyncReply>("sync", {
    runtime: {
      agent_id: input?.agentId ?? null,
      conversation_id: input?.conversationId || "default",
    },
    force_device_status: true,
  });
  return getAvailableSkills();
}

export async function skillEnable(skillPath: string): Promise<string> {
  const reply = await request<SkillCommandReply>("skill_enable", {
    skill_path: skillPath,
  });
  return reply.skill_name ?? reply.name ?? "";
}

export async function skillDisable(name: string): Promise<string> {
  const reply = await request<SkillCommandReply>("skill_disable", {
    name,
  });
  return reply.skill_name ?? reply.name ?? name;
}
