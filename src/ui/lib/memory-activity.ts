import type { MemoryActivityCommit } from "../types";
import type { CommitRegion } from "./memory-graph";

export const ACTIVITY_WEEKS = 26;
export const DAYS_PER_WEEK = 7;

export type ActivityLevel = 0 | 1 | 2 | 3 | 4;

export type ActivityCell = {
  dateKey: string;
  date: Date;
  label: string;
  dayOfWeek: number; // 0 = Mon .. 6 = Sun
  weekIndex: number; // 0 .. 25
  count: number;
  level: ActivityLevel;
  isFuture: boolean;
};

export type ActivityMonthLabel = {
  weekIndex: number;
  label: string;
};

export type ActivityGrid = {
  weeks: ActivityCell[][];
  monthLabels: ActivityMonthLabel[];
  totalChanges: number;
  dreamCount: number;
  coveredDays: number;
  maxCount: number;
  startDateKey: string;
  endDateKey: string;
};

export type ActivityCommitItem = MemoryActivityCommit & {
  timestampMs: number;
  dateKey: string;
  region: CommitRegion;
};

export type ActivityDayGroup = {
  dateKey: string;
  label: string;
  commits: ActivityCommitItem[];
};

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const CORE_PREFIXES = new Set(["memory", "core", "conduct", "persona", "human"]);
const SKILLS_PREFIXES = new Set(["skills"]);
const REFERENCE_PREFIXES = new Set(["projects", "reference"]);

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Bucket a timestamp into the user's LOCAL calendar day (`YYYY-MM-DD`).
 * Never uses UTC date getters, so a commit at 23:30 local time lands on that local day.
 */
export function localDateKey(timestamp: string | number | Date): string | null {
  const date = timestamp instanceof Date ? timestamp : new Date(timestamp);
  if (Number.isNaN(date.getTime())) return null;
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Format a local Date as "12 Nov". */
export function formatShortDayMonth(date: Date): string {
  return `${date.getDate()} ${SHORT_MONTHS[date.getMonth()] ?? ""}`;
}

/**
 * Identify reflection-pass ("dream") commits strictly by the unambiguous
 * `author_name === "Reflection Subagent"` metadata rather than guessing from message prose.
 */
export function isReflectionDreamCommit(commit: Pick<MemoryActivityCommit, "author_name">): boolean {
  return commit.author_name?.trim().toLowerCase() === "reflection subagent";
}

/**
 * Derive region colour from a commit message prefix ("memory: ...", "skills: ...", etc.).
 * Unknown prefixes or messages without a prefix fall back to "neutral".
 */
export function commitRegionFromMessage(message: string): CommitRegion {
  const match = /^\s*([a-zA-Z0-9_-]+)\s*:/.exec(message);
  if (!match) return "neutral";
  const prefix = match[1]!.toLowerCase();
  if (CORE_PREFIXES.has(prefix)) return "core";
  if (SKILLS_PREFIXES.has(prefix)) return "skills";
  if (REFERENCE_PREFIXES.has(prefix)) return "reference";
  return "neutral";
}

function intensityLevel(count: number, maxCount: number): ActivityLevel {
  if (count <= 0) return 0;
  if (maxCount <= 4) {
    return Math.min(4, count) as ActivityLevel;
  }
  const ratio = count / maxCount;
  if (ratio <= 0.25) return 1;
  if (ratio <= 0.5) return 2;
  if (ratio <= 0.75) return 3;
  return 4;
}

function addLocalDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

/**
 * Build the 26-week contribution grid ending today in the user's local timezone.
 * Rows run Monday (0) through Sunday (6), matching Mon/Wed/Fri axis labels.
 */
export function buildActivityGrid(
  commits: readonly MemoryActivityCommit[],
  now: Date = new Date(),
): ActivityGrid {
  const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayDowMon0 = (todayLocal.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const currentWeekMonday = addLocalDays(todayLocal, -todayDowMon0);
  const startMonday = addLocalDays(currentWeekMonday, -(ACTIVITY_WEEKS - 1) * DAYS_PER_WEEK);

  const countsByDay = new Map<string, number>();
  const dreamsByDay = new Map<string, number>();
  for (const commit of commits) {
    const key = localDateKey(commit.timestamp);
    if (!key) continue;
    countsByDay.set(key, (countsByDay.get(key) ?? 0) + 1);
    if (isReflectionDreamCommit(commit)) {
      dreamsByDay.set(key, (dreamsByDay.get(key) ?? 0) + 1);
    }
  }

  const rawWeeks: Array<Array<Omit<ActivityCell, "level">>> = [];
  let maxCount = 0;
  let totalChanges = 0;
  let dreamCount = 0;
  let coveredDays = 0;

  for (let weekIndex = 0; weekIndex < ACTIVITY_WEEKS; weekIndex += 1) {
    const week: Array<Omit<ActivityCell, "level">> = [];
    for (let dayOfWeek = 0; dayOfWeek < DAYS_PER_WEEK; dayOfWeek += 1) {
      const date = addLocalDays(startMonday, weekIndex * DAYS_PER_WEEK + dayOfWeek);
      const dateKey = localDateKey(date)!;
      const isFuture = date.getTime() > todayLocal.getTime();
      const count = isFuture ? 0 : (countsByDay.get(dateKey) ?? 0);
      if (!isFuture) {
        coveredDays += 1;
        totalChanges += count;
        dreamCount += dreamsByDay.get(dateKey) ?? 0;
        if (count > maxCount) maxCount = count;
      }
      week.push({
        dateKey,
        date,
        label: formatShortDayMonth(date),
        dayOfWeek,
        weekIndex,
        count,
        isFuture,
      });
    }
    rawWeeks.push(week);
  }

  const weeks: ActivityCell[][] = rawWeeks.map((week) =>
    week.map((cell) => ({
      ...cell,
      level: cell.isFuture ? 0 : intensityLevel(cell.count, maxCount),
    })),
  );

  // Month headers above the first week column where each month begins (avoiding tight collisions).
  const monthLabels: ActivityMonthLabel[] = [];
  let lastMonth = -1;
  let lastWeekIndex = -3;
  for (let weekIndex = 0; weekIndex < ACTIVITY_WEEKS; weekIndex += 1) {
    const firstNonFuture = weeks[weekIndex]?.find((cell) => !cell.isFuture);
    if (!firstNonFuture) continue;
    const month = firstNonFuture.date.getMonth();
    if (month !== lastMonth) {
      if (weekIndex - lastWeekIndex >= 2) {
        monthLabels.push({ weekIndex, label: SHORT_MONTHS[month] ?? "" });
        lastWeekIndex = weekIndex;
      }
      lastMonth = month;
    }
  }

  return {
    weeks,
    monthLabels,
    totalChanges,
    dreamCount,
    coveredDays,
    maxCount,
    startDateKey: localDateKey(startMonday)!,
    endDateKey: localDateKey(todayLocal)!,
  };
}

/** Tooltip text for a contribution grid cell: "12 Nov · 3 changes" or "12 Nov · No changes". */
export function formatActivityTooltip(cell: Pick<ActivityCell, "label" | "count">): string {
  if (cell.count <= 0) return `${cell.label} · No changes`;
  return `${cell.label} · ${cell.count} ${cell.count === 1 ? "change" : "changes"}`;
}

/** Relative time label for the Recent changes list ("10h ago", "2d ago", etc.). */
export function formatActivityRelativeTime(timestamp: string | number, nowMs = Date.now()): string {
  const ms = typeof timestamp === "number" ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(ms)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ms) / 1000));
  if (diffSec < 60) return "just now";
  const minutes = Math.floor(diffSec / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const date = new Date(ms);
  return formatShortDayMonth(date);
}

/** Group commits by local calendar day, most recent first. */
export function groupCommitsByDay(
  commits: readonly MemoryActivityCommit[],
  now: Date = new Date(),
): ActivityDayGroup[] {
  const todayLocal = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayKey = localDateKey(todayLocal)!;
  const yesterdayKey = localDateKey(addLocalDays(todayLocal, -1))!;
  const currentYear = todayLocal.getFullYear();

  const items: ActivityCommitItem[] = [];
  for (const commit of commits) {
    const ms = Date.parse(commit.timestamp);
    const dateKey = localDateKey(commit.timestamp);
    if (!dateKey || !Number.isFinite(ms)) continue;
    items.push({
      ...commit,
      timestampMs: ms,
      dateKey,
      region: commitRegionFromMessage(commit.message),
    });
  }

  items.sort((a, b) => b.timestampMs - a.timestampMs);

  const groups: ActivityDayGroup[] = [];
  const byKey = new Map<string, ActivityDayGroup>();

  for (const item of items) {
    let group = byKey.get(item.dateKey);
    if (!group) {
      const date = new Date(item.timestampMs);
      let label: string;
      if (item.dateKey === todayKey) label = "Today";
      else if (item.dateKey === yesterdayKey) label = "Yesterday";
      else if (date.getFullYear() === currentYear) label = formatShortDayMonth(date);
      else label = `${formatShortDayMonth(date)} ${date.getFullYear()}`;

      group = { dateKey: item.dateKey, label, commits: [] };
      byKey.set(item.dateKey, group);
      groups.push(group);
    }
    group.commits.push(item);
  }

  return groups;
}
