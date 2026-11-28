import type { CollectionSkill, InstalledSkill } from "../types";

const SKILL_PATH_RE = /^skills\/([^/]+)\/SKILL\.md$/;

/** Extract the uppercase first character of a skill name for its 40px tile. */
export function skillInitial(name: string): string {
  const trimmed = name.trim();
  return trimmed ? trimmed[0]!.toUpperCase() : "?";
}

/** Extract `<name>` from `skills/<name>/SKILL.md`, or null if not a skill entrypoint. */
export function extractSkillFolderName(path: string): string | null {
  const match = SKILL_PATH_RE.exec(path);
  return match?.[1] ?? null;
}

/** Normalize a skill display name into its MemFS folder segment. */
export function sanitizeSkillFolderName(name: string, fallback = "skill"): string {
  for (const raw of [name, fallback]) {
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

/** Decide whether a collection entry is already installed by matching against MemFS skills. */
export function isCollectionSkillInstalled(
  item: Pick<CollectionSkill, "name" | "folderName">,
  installedSkills: readonly InstalledSkill[],
): boolean {
  const targetName = item.name.trim().toLowerCase();
  const targetFolder = item.folderName.trim().toLowerCase();
  const targetSlug = sanitizeSkillFolderName(item.name, item.folderName).toLowerCase();

  return installedSkills.some((installed) => {
    if (installed.name.trim().toLowerCase() === targetName) return true;
    const installedFolder = extractSkillFolderName(installed.path)?.toLowerCase();
    return Boolean(
      installedFolder && (installedFolder === targetFolder || installedFolder === targetSlug),
    );
  });
}

/** Case-insensitive search across collection skill name, description, folder, and category. */
export function filterCollectionSkills(
  items: readonly CollectionSkill[],
  query: string,
): CollectionSkill[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...items];
  return items.filter(
    (item) =>
      item.name.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      item.folderName.toLowerCase().includes(needle) ||
      item.category.toLowerCase().includes(needle),
  );
}
