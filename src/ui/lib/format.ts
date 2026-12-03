import type { ModelOption } from "../types";

const isWindows = window.bridge.platform === "win32";

/** Last two segments of a path, enough to recognize a project folder. */
export function shortPath(path: string): string {
  const parts = path.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return path;
  return `${isWindows ? "" : ".../"}${parts.slice(-2).join("/")}`;
}

export function folderName(path: string): string {
  return path.split(/[\\/]+/).filter(Boolean).pop() ?? path;
}

export function relativeTime(timestamp: number, now = Date.now()): string {
  if (!timestamp) return "";
  const minutes = Math.floor((now - timestamp) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * Format an ISO message timestamp for display under a transcript bubble using
 * the resolved locale (`Intl.DateTimeFormat` + `Intl.RelativeTimeFormat`):
 * - same calendar day  -> time only (e.g. "14:32")
 * - previous day       -> localized yesterday + time (e.g. "Ayer 14:32" / "Yesterday 14:32")
 * - older              -> day + short month + time (e.g. "2 dic, 14:32")
 */
export function formatMessageTime(
  iso: string | undefined,
  options?: { now?: Date | number; locale?: string },
): string {
  if (!iso) return "";
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return "";
  const now = options?.now instanceof Date ? options.now : new Date(options?.now ?? Date.now());
  const locale = options?.locale;

  const startOfTarget = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayDiff = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (dayDiff === 0) {
    return new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(target);
  }
  if (dayDiff === 1) {
    const time = new Intl.DateTimeFormat(locale, {
      hour: "2-digit",
      minute: "2-digit",
    }).format(target);
    const rawYesterday = new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-1, "day");
    const yesterday = rawYesterday.charAt(0).toLocaleUpperCase(locale) + rawYesterday.slice(1);
    return `${yesterday} ${time}`;
  }
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(target);
}

/** Full date + time string for the `<time title>` tooltip (e.g. "30 nov 2026, 09:47"). */
export function formatMessageFullDate(
  iso: string | undefined,
  options?: { locale?: string },
): string {
  if (!iso) return "";
  const target = new Date(iso);
  if (Number.isNaN(target.getTime())) return "";
  return new Intl.DateTimeFormat(options?.locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(target);
}

export function modelLabel(handle: string | null, models: ModelOption[]): string {
  if (!handle) return "Default model";
  const match = models.find((model) => model.handle === handle || model.id === handle);
  return match?.label ?? handle.split("/").pop() ?? handle;
}

/** Input fields that best describe a tool call, in priority order. */
const SUMMARY_KEYS = [
  "command",
  "cmd",
  "file_path",
  "path",
  "pattern",
  "query",
  "url",
  "description",
  "prompt",
];

/** One line describing what a tool call is doing, whatever toolset the model uses. */
export function toolSummary(input: Record<string, unknown>): string {
  for (const key of SUMMARY_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (Array.isArray(value) && value.every((item) => typeof item === "string")) {
      return value.join(" ");
    }
  }
  return "";
}

/**
 * Show paths inside the chat's working folder relative to it. Tools report
 * absolute paths, which push the part that matters out of view.
 */
export function relativeToFolder(text: string, folder: string): string {
  const root = folder.replace(/[\\/]+$/, "");
  if (!root) return text;
  const escaped = root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    text
      .replace(new RegExp(`${escaped}[\\\\/]`, "g"), "")
      // The folder itself, but not a sibling whose name starts the same way.
      .replace(new RegExp(`${escaped}(?=$|[\\s"'])`, "g"), ".")
  );
}

/** "exec_command" and "WebFetch" both become readable labels. */
export function toolLabel(name: string): string {
  const spaced = name
    .replace(/^mcp__/, "")
    .replace(/__/g, ": ")
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
