import type { AvailableSkill, InstalledSkill, SkillSource } from "../types.js";
import { getLastDeviceStatus, onDeviceStatus, request } from "./control.js";
import { deleteMemoryFile, listMemory, readMemoryFile } from "./memory.js";

const VALID_SOURCES = new Set<SkillSource>(["bundled", "global", "agent", "project"]);
const SKILL_PATH_RE = /^skills\/([^/]+)\/SKILL\.md$/;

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
 * Parse YAML frontmatter for `name` and `description`, falling back to
 * `fallbackName` and the first non-empty body line when absent.
 */
export function parseSkillFrontmatter(
  content: string,
  fallbackName: string,
): { name: string; description: string; body: string } {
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
  };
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
      return {
        name: parsed.name,
        description: parsed.description || entry.description || "",
        path: entry.path,
        size: entry.size,
      };
    }),
  );

  return skills.sort((a, b) => a.name.localeCompare(b.name));
}

/** Delete all files in an installed skill's MemFS folder (`skills/<name>/`). */
export async function deleteSkill(agentId: string, skillPath: string): Promise<void> {
  const folder = extractSkillFolder(skillPath);
  if (!folder) {
    await deleteMemoryFile(agentId, skillPath);
    return;
  }
  const prefix = `skills/${folder}/`;
  const overview = await listMemory(agentId);
  const targets = overview.files
    .filter((file) => file.path === skillPath || file.path.startsWith(prefix))
    .map((file) => file.path);
  const paths = targets.length > 0 ? targets : [skillPath];
  for (const path of paths) {
    await deleteMemoryFile(agentId, path);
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
