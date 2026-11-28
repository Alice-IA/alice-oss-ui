import type { CronTask } from "../../electron/libs/schedules";
import type { ConversationSummary } from "../types";

export type RecurrenceKind = "daily" | "weekdays" | "weekly" | "monthly" | "once";

export type HeartbeatWhenKind = "every_few_hours" | RecurrenceKind;

export const HEARTBEAT_INTERVAL_OPTIONS = [2, 3, 4, 6, 8, 12] as const;

export const HEARTBEAT_OK_TOKEN = "HEARTBEAT_OK";

export type WindowCronErrorCode =
  | "invalid_time"
  | "invalid_interval"
  | "invalid_range"
  | "single_fire_only";

export type WindowCronResult =
  | {
      ok: true;
      cron: string;
      summary: string;
      hours: number[];
    }
  | {
      ok: false;
      code: WindowCronErrorCode;
      error: string;
    };

export function buildWindowCron({
  everyHours,
  startTime,
  endTime,
}: {
  everyHours: number;
  startTime: string;
  endTime: string;
}): WindowCronResult {
  const start = parseTimeHHMM(startTime);
  const end = parseTimeHHMM(endTime);
  if (!start || !end) {
    return {
      ok: false,
      code: "invalid_time",
      error: "Choose valid start and end times.",
    };
  }
  if (!Number.isInteger(everyHours) || everyHours < 1 || everyHours > 23) {
    return {
      ok: false,
      code: "invalid_interval",
      error: "Interval must be between 1 and 23 hours.",
    };
  }
  if (start.hour >= end.hour) {
    return {
      ok: false,
      code: "invalid_range",
      error: "End time must be after start time.",
    };
  }
  if (end.hour - start.hour < everyHours) {
    return {
      ok: false,
      code: "single_fire_only",
      error:
        "Window is shorter than the interval (would fire only once). Increase the end time or shorten the interval.",
    };
  }

  const hours: number[] = [];
  for (let h = start.hour; h <= end.hour; h += everyHours) {
    hours.push(h);
  }

  const unit = everyHours === 1 ? "hour" : "hours";
  return {
    ok: true,
    cron: `${start.minute} ${start.hour}-${end.hour}/${everyHours} * * *`,
    summary: `Every ${everyHours} ${unit}. ${formatHHMM(start.hour, start.minute)}-${formatHHMM(end.hour, 0)}`,
    hours,
  };
}

export function buildHeartbeatPrompt(extraInstructions?: string): string {
  const base =
    "This is a quiet check-in, not a request from the user. Review your memory and your recent conversations. If there is something genuinely worth telling the user, say it briefly. If there is nothing worth saying, reply with exactly HEARTBEAT_OK and nothing else.";
  const extra = extraInstructions?.trim();
  return extra ? `${base}\n${extra}` : base;
}

export const RECURRENCE_OPTIONS: ReadonlyArray<{ value: RecurrenceKind; label: string }> = [
  { value: "daily", label: "Every day" },
  { value: "weekdays", label: "Weekdays (Mon-Fri)" },
  { value: "weekly", label: "Every week" },
  { value: "monthly", label: "Every month" },
  { value: "once", label: "Once" },
];

export const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

export const MAIN_CHAT_OPTION = "__main__";
export const NEW_CHAT_OPTION = "__new__";

export type ChatTargetOption = {
  value: string;
  label: string;
  kind: "main" | "new" | "existing";
};

export function getLocalTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function todayLocalDateString(now = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function parseTimeHHMM(time: string): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time.trim());
  if (!match) return null;
  return {
    hour: Number.parseInt(match[1]!, 10),
    minute: Number.parseInt(match[2]!, 10),
  };
}

export function formatHHMM(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function parseDateYYYYMMDD(date: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date.trim());
  if (!match) return null;
  const year = Number.parseInt(match[1]!, 10);
  const month = Number.parseInt(match[2]!, 10);
  const day = Number.parseInt(match[3]!, 10);
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export interface ScheduleCronInput {
  when: RecurrenceKind;
  time: string;
  weekday?: number;
  monthDay?: number;
  date?: string;
}

export function buildScheduleCron(input: ScheduleCronInput): {
  cron: string;
  scheduledFor?: string;
} {
  const parsedTime = parseTimeHHMM(input.time);
  if (!parsedTime) return { cron: "" };
  const { hour, minute } = parsedTime;

  switch (input.when) {
    case "daily":
      return { cron: `${minute} ${hour} * * *` };
    case "weekdays":
      return { cron: `${minute} ${hour} * * 1-5` };
    case "weekly": {
      const weekday =
        typeof input.weekday === "number" &&
        Number.isInteger(input.weekday) &&
        input.weekday >= 0 &&
        input.weekday <= 6
          ? input.weekday
          : 1;
      return { cron: `${minute} ${hour} * * ${weekday}` };
    }
    case "monthly": {
      const monthDay =
        typeof input.monthDay === "number" &&
        Number.isInteger(input.monthDay) &&
        input.monthDay >= 1 &&
        input.monthDay <= 31
          ? input.monthDay
          : 1;
      return { cron: `${minute} ${hour} ${monthDay} * *` };
    }
    case "once": {
      const parsedDate = input.date ? parseDateYYYYMMDD(input.date) : null;
      if (!parsedDate) return { cron: "" };
      const localDate = new Date(
        parsedDate.year,
        parsedDate.month - 1,
        parsedDate.day,
        hour,
        minute,
        0,
        0,
      );
      return {
        cron: `${minute} ${hour} ${parsedDate.day} ${parsedDate.month} *`,
        scheduledFor: localDate.toISOString(),
      };
    }
  }
}

export interface ScheduleFormValidationInput extends ScheduleCronInput {
  name: string;
  prompt: string;
}

export function validateScheduleForm(input: ScheduleFormValidationInput): {
  valid: boolean;
  missing: string[];
  message: string | null;
} {
  const missing: string[] = [];
  if (!input.name.trim()) missing.push("name");
  if (!input.prompt.trim()) missing.push("message to the agent");
  if (!parseTimeHHMM(input.time)) missing.push("time");
  if (input.when === "once" && (!input.date || !parseDateYYYYMMDD(input.date))) {
    missing.push("date");
  }
  if (
    input.when === "weekly" &&
    (typeof input.weekday !== "number" ||
      !Number.isInteger(input.weekday) ||
      input.weekday < 0 ||
      input.weekday > 6)
  ) {
    missing.push("day of week");
  }
  if (
    input.when === "monthly" &&
    (typeof input.monthDay !== "number" ||
      !Number.isInteger(input.monthDay) ||
      input.monthDay < 1 ||
      input.monthDay > 31)
  ) {
    missing.push("day of month");
  }

  return {
    valid: missing.length === 0,
    missing,
    message: missing.length > 0 ? `Missing: ${missing.join(", ")}.` : null,
  };
}

export function formatScheduleSummary(input: ScheduleCronInput): string {
  const parsedTime = parseTimeHHMM(input.time);
  if (!parsedTime) return "";
  const hhmm = formatHHMM(parsedTime.hour, parsedTime.minute);

  switch (input.when) {
    case "daily":
      return `Every day at ${hhmm}`;
    case "weekdays":
      return `Weekdays (Mon-Fri) at ${hhmm}`;
    case "weekly": {
      const weekday =
        typeof input.weekday === "number" && input.weekday >= 0 && input.weekday <= 6
          ? input.weekday
          : 1;
      return `Every ${WEEKDAY_NAMES[weekday]} at ${hhmm}`;
    }
    case "monthly": {
      const monthDay =
        typeof input.monthDay === "number" && input.monthDay >= 1 && input.monthDay <= 31
          ? input.monthDay
          : 1;
      return `Every month on day ${monthDay} at ${hhmm}`;
    }
    case "once": {
      const parsedDate = input.date ? parseDateYYYYMMDD(input.date) : null;
      return parsedDate ? `Once on ${input.date} at ${hhmm}` : `Once at ${hhmm}`;
    }
  }
}

export function cronToHuman(
  cron: string,
  options?: { recurring?: boolean; scheduledFor?: string | null },
): string {
  const trimmed = cron.trim();
  const parts = trimmed.split(/\s+/);

  if (parts.length === 5) {
    const [minField, hourField, domField, monthField, dowField] = parts as [
      string,
      string,
      string,
      string,
      string,
    ];

    const everyMin = /^\*\/(\d+)$/.exec(minField);
    if (everyMin && hourField === "*" && domField === "*" && monthField === "*" && dowField === "*") {
      const n = Number.parseInt(everyMin[1]!, 10);
      return n === 1 ? "Every minute" : `Every ${n} minutes`;
    }

    const everyHour = /^\*\/(\d+)$/.exec(hourField);
    if (minField === "0" && everyHour && domField === "*" && monthField === "*" && dowField === "*") {
      const n = Number.parseInt(everyHour[1]!, 10);
      return n === 1 ? "Every hour" : `Every ${n} hours`;
    }

    if (/^\d+$/.test(minField)) {
      const minute = Number.parseInt(minField, 10);
      if (minute >= 0 && minute <= 59) {
        const steppedRange = /^(\d+)-(\d+)\/(\d+)$/.exec(hourField);
        if (steppedRange && domField === "*" && monthField === "*" && dowField === "*") {
          const startHour = Number.parseInt(steppedRange[1]!, 10);
          const endHour = Number.parseInt(steppedRange[2]!, 10);
          const step = Number.parseInt(steppedRange[3]!, 10);
          if (
            startHour >= 0 &&
            startHour <= 23 &&
            endHour >= 0 &&
            endHour <= 23 &&
            step >= 1 &&
            step <= 23
          ) {
            const unit = step === 1 ? "hour" : "hours";
            return `Every ${step} ${unit}. ${formatHHMM(startHour, minute)}-${formatHHMM(endHour, 0)}`;
          }
        }
      }
    }

    if (/^\d+$/.test(minField) && /^\d+$/.test(hourField)) {
      const minute = Number.parseInt(minField, 10);
      const hour = Number.parseInt(hourField, 10);
      if (minute >= 0 && minute <= 59 && hour >= 0 && hour <= 23) {
        const hhmm = formatHHMM(hour, minute);

        if (options?.recurring === false) {
          if (options.scheduledFor) {
            const ms = Date.parse(options.scheduledFor);
            if (!Number.isNaN(ms)) {
              const d = new Date(ms);
              const dateLabel = d.toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                year: "numeric",
              });
              return `Once on ${dateLabel} at ${hhmm}`;
            }
          }
          if (/^\d+$/.test(domField) && /^\d+$/.test(monthField) && dowField === "*") {
            return `Once on ${monthField}/${domField} at ${hhmm}`;
          }
          return `Once at ${hhmm}`;
        }

        if (domField === "*" && monthField === "*" && dowField === "*") {
          return `Every day at ${hhmm}`;
        }
        if (domField === "*" && monthField === "*" && dowField === "1-5") {
          return `Weekdays (Mon-Fri) at ${hhmm}`;
        }
        if (domField === "*" && monthField === "*" && /^[0-7]$/.test(dowField)) {
          const dayIndex = Number.parseInt(dowField, 10) % 7;
          return `Every ${WEEKDAY_NAMES[dayIndex]} at ${hhmm}`;
        }
        if (/^\d+$/.test(domField) && monthField === "*" && dowField === "*") {
          const dom = Number.parseInt(domField, 10);
          if (dom >= 1 && dom <= 31) {
            return `Every month on day ${dom} at ${hhmm}`;
          }
        }
      }
    }
  }

  return trimmed;
}

export function buildChatOptions(
  conversations: ConversationSummary[],
  agentId: string | null,
  activeId: string | null,
): ChatTargetOption[] {
  const agentConversations = conversations
    .filter(
      (conv) =>
        (!agentId || conv.agentId === agentId) &&
        !conv.archived &&
        conv.id !== "default",
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);

  const hasMainTitleCollision = agentConversations.some(
    (conv) => conv.title.trim().toLowerCase() === "main chat",
  );

  const options: ChatTargetOption[] = [
    {
      value: MAIN_CHAT_OPTION,
      label: hasMainTitleCollision ? "Main chat (default)" : "Main chat",
      kind: "main",
    },
    {
      value: NEW_CHAT_OPTION,
      label: "New chat",
      kind: "new",
    },
  ];

  for (const conv of agentConversations) {
    const baseTitle = conv.title.trim() || "Untitled chat";
    options.push({
      value: conv.id,
      label: conv.id === activeId ? `${baseTitle} (current)` : baseTitle,
      kind: "existing",
    });
  }

  return options;
}

export function formatRelativeAge(timestampMs: number, now = Date.now()): string {
  const diffMs = Math.max(0, now - timestampMs);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestampMs).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function formatLastRunLine(
  task: Pick<CronTask, "last_run_at" | "last_fired_at" | "fired_at" | "last_run_outcome">,
  now = Date.now(),
): string {
  const timestamp = task.last_run_at ?? task.last_fired_at ?? task.fired_at ?? null;
  const outcome = task.last_run_outcome ?? null;
  if (!timestamp && !outcome) {
    return "Hasn't run yet";
  }
  const ms = timestamp ? Date.parse(timestamp) : Number.NaN;
  const when = !Number.isNaN(ms) ? formatRelativeAge(ms, now) : "";
  const outcomeLabel = outcome || "finished";
  return when ? `Last run ${when} — ${outcomeLabel}` : `Last run — ${outcomeLabel}`;
}
