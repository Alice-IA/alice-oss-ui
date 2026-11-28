import { describe, expect, it, vi } from "vitest";
import {
  MAIN_CHAT_OPTION,
  NEW_CHAT_OPTION,
  RECURRENCE_OPTIONS,
  buildChatOptions,
  buildHeartbeatPrompt,
  buildScheduleCron,
  buildWindowCron,
  cronToHuman,
  formatLastRunLine,
  formatScheduleSummary,
  getLocalTimeZone,
  validateScheduleForm,
} from "../../src/ui/lib/schedules";
import type { ConversationSummary } from "../../src/ui/types";

describe("recurrence options and cron building", () => {
  it("exacts the five recurrence options in order", () => {
    expect(RECURRENCE_OPTIONS.map((o) => o.label)).toEqual([
      "Every day",
      "Weekdays (Mon-Fri)",
      "Every week",
      "Every month",
      "Once",
    ]);
  });

  it("builds cron expressions for every recurrence type", () => {
    expect(buildScheduleCron({ when: "daily", time: "09:00" })).toEqual({
      cron: "0 9 * * *",
    });
    expect(buildScheduleCron({ when: "weekdays", time: "08:30" })).toEqual({
      cron: "30 8 * * 1-5",
    });
    expect(buildScheduleCron({ when: "weekly", time: "14:15", weekday: 3 })).toEqual({
      cron: "15 14 * * 3",
    });
    expect(buildScheduleCron({ when: "monthly", time: "07:05", monthDay: 15 })).toEqual({
      cron: "5 7 15 * *",
    });

    const once = buildScheduleCron({
      when: "once",
      time: "16:45",
      date: "2026-12-01",
    });
    expect(once.cron).toBe("45 16 1 12 *");
    expect(once.scheduledFor).toBe(new Date(2026, 11, 1, 16, 45, 0, 0).toISOString());
  });

  it("humanizes daily, weekdays, weekly, monthly, and one-off schedules", () => {
    expect(cronToHuman("0 9 * * *")).toBe("Every day at 09:00");
    expect(cronToHuman("30 6 * * *")).toBe("Every day at 06:30");
    expect(cronToHuman("0 9 * * 1-5")).toBe("Weekdays (Mon-Fri) at 09:00");
    expect(cronToHuman("15 14 * * 1")).toBe("Every Monday at 14:15");
    expect(cronToHuman("5 7 15 * *")).toBe("Every month on day 15 at 07:05");
    expect(cronToHuman("0 */6 * * *")).toBe("Every 6 hours");
    expect(cronToHuman("*/15 * * * *")).toBe("Every 15 minutes");
    expect(cronToHuman("45 16 1 12 *", { recurring: false })).toBe("Once on 12/1 at 16:45");
  });

  it("formats summaries cleanly", () => {
    expect(formatScheduleSummary({ when: "daily", time: "09:00" })).toBe("Every day at 09:00");
    expect(formatScheduleSummary({ when: "weekdays", time: "09:00" })).toBe(
      "Weekdays (Mon-Fri) at 09:00",
    );
  });
});

describe("schedule form validation and timezone", () => {
  it("reports missing name, message, time, and date for Once", () => {
    const empty = validateScheduleForm({
      name: "  ",
      prompt: "",
      when: "daily",
      time: "",
    });
    expect(empty.valid).toBe(false);
    expect(empty.missing).toEqual(["name", "message to the agent", "time"]);
    expect(empty.message).toContain("name");
    expect(empty.message).toContain("message to the agent");
    expect(empty.message).toContain("time");

    const onceMissingDate = validateScheduleForm({
      name: "One-off",
      prompt: "Ping",
      when: "once",
      time: "09:00",
      date: "",
    });
    expect(onceMissingDate.valid).toBe(false);
    expect(onceMissingDate.missing).toEqual(["date"]);

    const validOnce = validateScheduleForm({
      name: "One-off",
      prompt: "Ping",
      when: "once",
      time: "09:00",
      date: "2026-12-01",
    });
    expect(validOnce.valid).toBe(true);
    expect(validOnce.message).toBeNull();
  });

  it("derives the local IANA timezone dynamically without hardcoding", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(
      () =>
        ({
          resolvedOptions: () => ({ timeZone: "Asia/Tokyo" }),
        }) as unknown as Intl.DateTimeFormat,
    );
    expect(getLocalTimeZone()).toBe("Asia/Tokyo");
    spy.mockRestore();
  });
});

describe("In which chat option ordering", () => {
  const conv = (id: string, title: string, updatedAt: number, agentId = "agent-1"): ConversationSummary => ({
    id,
    agentId,
    title,
    updatedAt,
    model: null,
    cwd: null,
  });

  it("pins Main chat first and New chat second even with no conversations", () => {
    expect(buildChatOptions([], "agent-1", null)).toEqual([
      { value: MAIN_CHAT_OPTION, label: "Main chat", kind: "main" },
      { value: NEW_CHAT_OPTION, label: "New chat", kind: "new" },
    ]);
  });

  it("orders existing conversations most recent first and marks the active one current", () => {
    const list = [
      conv("conv-old", "Older thread", 100),
      conv("conv-other", "Other agent", 500, "agent-2"),
      conv("conv-cur", "Active thread", 200),
      conv("conv-new", "Newest thread", 300),
    ];

    expect(buildChatOptions(list, "agent-1", "conv-cur")).toEqual([
      { value: MAIN_CHAT_OPTION, label: "Main chat", kind: "main" },
      { value: NEW_CHAT_OPTION, label: "New chat", kind: "new" },
      { value: "conv-new", label: "Newest thread", kind: "existing" },
      { value: "conv-cur", label: "Active thread (current)", kind: "existing" },
      { value: "conv-old", label: "Older thread", kind: "existing" },
    ]);
  });

  it("disambiguates Main chat as Main chat (default) when a real conversation shares that title", () => {
    const list = [conv("conv-main-title", "Main chat", 200)];
    expect(buildChatOptions(list, "agent-1", "conv-main-title")).toEqual([
      { value: MAIN_CHAT_OPTION, label: "Main chat (default)", kind: "main" },
      { value: NEW_CHAT_OPTION, label: "New chat", kind: "new" },
      { value: "conv-main-title", label: "Main chat (current)", kind: "existing" },
    ]);
  });
});

describe("last-run formatting", () => {
  it("shows Hasn't run yet when there are no runs", () => {
    expect(formatLastRunLine({})).toBe("Hasn't run yet");
  });

  it("formats relative time and outcome when runs exist", () => {
    const now = Date.UTC(2026, 10, 28, 12, 0, 0);
    expect(
      formatLastRunLine(
        {
          last_run_at: new Date(now - 5 * 60_000).toISOString(),
          last_run_outcome: "queued",
        },
        now,
      ),
    ).toBe("Last run 5m ago — queued");
  });
});

describe("buildWindowCron and heartbeat prompt", () => {
  it("builds exact-multiple stepped range (9-22/4 -> 9,13,17,21)", () => {
    const res = buildWindowCron({ everyHours: 4, startTime: "09:00", endTime: "22:00" });
    expect(res).toEqual({
      ok: true,
      cron: "0 9-22/4 * * *",
      summary: "Every 4 hours. 09:00-22:00",
      hours: [9, 13, 17, 21],
    });
    expect(cronToHuman("0 9-22/4 * * *")).toBe("Every 4 hours. 09:00-22:00");
  });

  it("builds non-multiple stepped range (9-22/5 -> 9,14,19)", () => {
    const res = buildWindowCron({ everyHours: 5, startTime: "09:00", endTime: "22:00" });
    expect(res).toEqual({
      ok: true,
      cron: "0 9-22/5 * * *",
      summary: "Every 5 hours. 09:00-22:00",
      hours: [9, 14, 19],
    });
  });

  it("builds a window crossing noon using startTime minutes and ignoring endTime minutes", () => {
    const res = buildWindowCron({ everyHours: 3, startTime: "10:15", endTime: "16:45" });
    expect(res).toEqual({
      ok: true,
      cron: "15 10-16/3 * * *",
      summary: "Every 3 hours. 10:15-16:00",
      hours: [10, 13, 16],
    });
  });

  it("rejects single-fire windows where (end - start) < everyHours", () => {
    const res = buildWindowCron({ everyHours: 4, startTime: "09:00", endTime: "12:00" });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("single_fire_only");
    }
  });

  it("rejects invalid ranges (start >= end) and invalid intervals", () => {
    const equalHours = buildWindowCron({ everyHours: 2, startTime: "09:00", endTime: "09:45" });
    expect(equalHours.ok).toBe(false);
    if (!equalHours.ok) expect(equalHours.code).toBe("invalid_range");

    const reversed = buildWindowCron({ everyHours: 2, startTime: "22:00", endTime: "09:00" });
    expect(reversed.ok).toBe(false);
    if (!reversed.ok) expect(reversed.code).toBe("invalid_range");

    const zeroInterval = buildWindowCron({ everyHours: 0, startTime: "09:00", endTime: "22:00" });
    expect(zeroInterval.ok).toBe(false);
    if (!zeroInterval.ok) expect(zeroInterval.code).toBe("invalid_interval");

    const hugeInterval = buildWindowCron({ everyHours: 24, startTime: "09:00", endTime: "22:00" });
    expect(hugeInterval.ok).toBe(false);
    if (!hugeInterval.ok) expect(hugeInterval.code).toBe("invalid_interval");
  });

  it("builds consistent heartbeat prompts with and without extra instructions", () => {
    const plain = buildHeartbeatPrompt();
    expect(plain).toContain("This is a quiet check-in, not a request from the user.");
    expect(plain).toContain("reply with exactly HEARTBEAT_OK and nothing else.");
    expect(plain.endsWith("nothing else.")).toBe(true);

    const withExtra = buildHeartbeatPrompt("  remind me to drink water  ");
    expect(withExtra).toBe(`${plain}\nremind me to drink water`);
  });
});
