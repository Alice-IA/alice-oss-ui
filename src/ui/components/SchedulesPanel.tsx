/**
 * Schedules panel — list, create, edit, run, pause/resume, delete, and inspect
 * run history for the selected agent's cron tasks via the app-server protocol.
 * Supports both normal schedules and Heartbeat check-ins.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import type { CronRunLogEntry, CronTask } from "../../electron/libs/schedules";
import {
  HEARTBEAT_INTERVAL_OPTIONS,
  MAIN_CHAT_OPTION,
  NEW_CHAT_OPTION,
  RECURRENCE_OPTIONS,
  WEEKDAY_NAMES,
  buildChatOptions,
  buildHeartbeatPrompt,
  buildScheduleCron,
  buildWindowCron,
  cronToHuman,
  formatLastRunLine,
  formatScheduleSummary,
  getLocalTimeZone,
  todayLocalDateString,
  validateScheduleForm,
  type HeartbeatWhenKind,
  type RecurrenceKind,
} from "../lib/schedules";
import { cloudOnlyMessage, selectIsCloudOnly, useAppStore } from "../store";
import { Spinner } from "./icons";

type RunsState = {
  loading: boolean;
  entries: CronRunLogEntry[];
  error: string | null;
  loaded: boolean;
};

type ScheduleFormValues = {
  name: string;
  prompt: string;
  when: RecurrenceKind;
  time: string;
  weekday: number;
  monthDay: number;
  date: string;
  chatTarget: string;
};

type HeartbeatFormValues = {
  name: string;
  extraInstructions: string;
  when: HeartbeatWhenKind;
  everyHours: number;
  startTime: string;
  endTime: string;
  time: string;
  weekday: number;
  monthDay: number;
  date: string;
  chatTarget: string;
};

function defaultFormValues(): ScheduleFormValues {
  return {
    name: "",
    prompt: "",
    when: "daily",
    time: "09:00",
    weekday: 1,
    monthDay: 1,
    date: todayLocalDateString(),
    chatTarget: MAIN_CHAT_OPTION,
  };
}

function defaultHeartbeatValues(): HeartbeatFormValues {
  return {
    name: "Heartbeat",
    extraInstructions: "",
    when: "every_few_hours",
    everyHours: 4,
    startTime: "09:00",
    endTime: "22:00",
    time: "09:00",
    weekday: 1,
    monthDay: 1,
    date: todayLocalDateString(),
    chatTarget: MAIN_CHAT_OPTION,
  };
}

function inferFormValuesFromTask(task: CronTask): ScheduleFormValues {
  const base = defaultFormValues();
  const parts = task.cron.trim().split(/\s+/);
  let when: RecurrenceKind = task.recurring === false ? "once" : "daily";
  let time = "09:00";
  let weekday = 1;
  let monthDay = 1;
  let date = todayLocalDateString();

  if (parts.length === 5 && /^\d+$/.test(parts[0]!) && /^\d+$/.test(parts[1]!)) {
    const minute = Number.parseInt(parts[0]!, 10);
    const hour = Number.parseInt(parts[1]!, 10);
    if (minute >= 0 && minute <= 59 && hour >= 0 && hour <= 23) {
      time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
    }
    const dom = parts[2]!;
    const month = parts[3]!;
    const dow = parts[4]!;
    if (task.recurring === false) {
      when = "once";
      if (task.scheduled_for) {
        const ms = Date.parse(task.scheduled_for);
        if (!Number.isNaN(ms)) {
          date = todayLocalDateString(new Date(ms));
        }
      }
    } else if (dom === "*" && month === "*" && dow === "1-5") {
      when = "weekdays";
    } else if (dom === "*" && month === "*" && /^[0-7]$/.test(dow)) {
      when = "weekly";
      weekday = Number.parseInt(dow, 10) % 7;
    } else if (/^\d+$/.test(dom) && month === "*" && dow === "*") {
      const parsedDom = Number.parseInt(dom, 10);
      if (parsedDom >= 1 && parsedDom <= 31) {
        when = "monthly";
        monthDay = parsedDom;
      }
    }
  }

  return {
    ...base,
    name: task.name,
    prompt: task.prompt ?? "",
    when,
    time,
    weekday,
    monthDay,
    date,
    chatTarget:
      task.conversation_id && task.conversation_id !== "new" && task.conversation_id !== "default"
        ? task.conversation_id
        : MAIN_CHAT_OPTION,
  };
}

/** Shared "In which chat" selector used by both schedule and heartbeat forms. */
function ChatTargetSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: ReturnType<typeof buildChatOptions>;
  onChange: (value: string) => void;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-xs font-medium text-ink-700">In which chat</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="field"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Shared day-of-week / day-of-month / date + time fields for standard recurrences. */
function StandardRecurrenceControls({
  when,
  time,
  weekday,
  monthDay,
  date,
  cronPreview,
  onTimeChange,
  onWeekdayChange,
  onMonthDayChange,
  onDateChange,
  helperText,
}: {
  when: RecurrenceKind;
  time: string;
  weekday: number;
  monthDay: number;
  date: string;
  cronPreview: string;
  onTimeChange: (value: string) => void;
  onWeekdayChange: (value: number) => void;
  onMonthDayChange: (value: number) => void;
  onDateChange: (value: string) => void;
  helperText: ReactNode;
}) {
  return (
    <>
      {when === "weekly" && (
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-700">Day of week</span>
          <select
            value={weekday}
            onChange={(event) => onWeekdayChange(Number.parseInt(event.target.value, 10))}
            className="field"
          >
            {WEEKDAY_NAMES.map((dayName, idx) => (
              <option key={dayName} value={idx}>
                {dayName}
              </option>
            ))}
          </select>
        </label>
      )}

      {when === "monthly" && (
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-700">Day of month</span>
          <select
            value={monthDay}
            onChange={(event) => onMonthDayChange(Number.parseInt(event.target.value, 10))}
            className="field"
          >
            {Array.from({ length: 31 }, (_, i) => i + 1).map((dayNum) => (
              <option key={dayNum} value={dayNum}>
                Day {dayNum}
              </option>
            ))}
          </select>
        </label>
      )}

      {when === "once" && (
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-700">Date</span>
          <input
            type="date"
            value={date}
            onChange={(event) => onDateChange(event.target.value)}
            className="field"
          />
        </label>
      )}

      {cronPreview && <p className="font-mono text-[11px] text-muted">Cron: {cronPreview}</p>}

      <div className="grid gap-1.5">
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-700">at</span>
          <input
            type="time"
            value={time}
            onChange={(event) => onTimeChange(event.target.value)}
            className="field"
          />
        </label>
        {helperText}
      </div>
    </>
  );
}

function FormFooter({
  invalidMessage,
  submitError,
  summary,
  saving,
  valid,
  onCancel,
}: {
  invalidMessage: string | null;
  submitError: string | null;
  summary: string;
  saving: boolean;
  valid: boolean;
  onCancel: () => void;
}) {
  return (
    <>
      {summary && <p className="text-xs text-muted">{summary}</p>}

      {submitError && (
        <p className="text-xs text-error" role="alert">
          {submitError}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <span className="text-xs text-muted">{!valid ? (invalidMessage ?? "") : ""}</span>
        <div className="ml-auto flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className="button-secondary px-4 py-1.5 text-xs"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!valid || saving}
            className="button-primary px-4 py-1.5 text-xs"
          >
            {saving && <Spinner className="h-3.5 w-3.5" />}
            Save
          </button>
        </div>
      </div>
    </>
  );
}

function ScheduleFormCard({
  heading,
  initialValues,
  chatOptions,
  saving,
  submitError,
  onCancel,
  onSubmit,
}: {
  heading: string;
  initialValues: ScheduleFormValues;
  chatOptions: ReturnType<typeof buildChatOptions>;
  saving: boolean;
  submitError: string | null;
  onCancel: () => void;
  onSubmit: (values: ScheduleFormValues) => Promise<void>;
}) {
  const [name, setName] = useState(initialValues.name);
  const [prompt, setPrompt] = useState(initialValues.prompt);
  const [when, setWhen] = useState<RecurrenceKind>(initialValues.when);
  const [time, setTime] = useState(initialValues.time);
  const [weekday, setWeekday] = useState(initialValues.weekday);
  const [monthDay, setMonthDay] = useState(initialValues.monthDay);
  const [date, setDate] = useState(initialValues.date);
  const [chatTarget, setChatTarget] = useState(initialValues.chatTarget);

  const timeZone = useMemo(() => getLocalTimeZone(), []);

  const cronPreview = useMemo(
    () => buildScheduleCron({ when, time, weekday, monthDay, date }).cron,
    [when, time, weekday, monthDay, date],
  );

  const summary = useMemo(
    () => formatScheduleSummary({ when, time, weekday, monthDay, date }),
    [when, time, weekday, monthDay, date],
  );

  const validation = useMemo(
    () => validateScheduleForm({ name, prompt, when, time, weekday, monthDay, date }),
    [name, prompt, when, time, weekday, monthDay, date],
  );

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!validation.valid || saving) return;
    void onSubmit({ name, prompt, when, time, weekday, monthDay, date, chatTarget });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="grid gap-4 rounded-xl border border-border bg-surface p-5"
    >
      <h2 className="text-[15px] font-semibold text-ink-900">{heading}</h2>

      <label className="grid gap-1.5">
        <span className="text-xs font-medium text-ink-700">Name</span>
        <input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Morning check-in"
          className="field"
        />
      </label>

      <label className="grid gap-1.5">
        <span className="text-xs font-medium text-ink-700">Message to the agent</span>
        <textarea
          rows={4}
          value={prompt}
          onChange={(event) => setPrompt(event.target.value)}
          placeholder="Good morning! Look at my calendar notes and plan the day with me."
          className="field resize-y"
        />
      </label>

      <div className="grid gap-3">
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-700">When</span>
          <select
            value={when}
            onChange={(event) => setWhen(event.target.value as RecurrenceKind)}
            className="field"
          >
            {RECURRENCE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <StandardRecurrenceControls
          when={when}
          time={time}
          weekday={weekday}
          monthDay={monthDay}
          date={date}
          cronPreview={cronPreview}
          onTimeChange={setTime}
          onWeekdayChange={setWeekday}
          onMonthDayChange={setMonthDay}
          onDateChange={setDate}
          helperText={
            <p className="text-[11.5px] leading-relaxed text-muted">
              Recurring times use this computer&apos;s local clock ({timeZone}). A schedule starts an
              agent turn; it does not enforce an end time.
            </p>
          }
        />
      </div>

      <ChatTargetSelect value={chatTarget} options={chatOptions} onChange={setChatTarget} />

      <FormFooter
        invalidMessage={validation.message}
        submitError={submitError}
        summary={summary}
        saving={saving}
        valid={validation.valid}
        onCancel={onCancel}
      />
    </form>
  );
}

function HeartbeatFormCard({
  chatOptions,
  saving,
  submitError,
  onCancel,
  onSubmit,
}: {
  chatOptions: ReturnType<typeof buildChatOptions>;
  saving: boolean;
  submitError: string | null;
  onCancel: () => void;
  onSubmit: (values: HeartbeatFormValues) => Promise<void>;
}) {
  const initial = useMemo(() => defaultHeartbeatValues(), []);
  const [name, setName] = useState(initial.name);
  const [extraInstructions, setExtraInstructions] = useState(initial.extraInstructions);
  const [when, setWhen] = useState<HeartbeatWhenKind>(initial.when);
  const [everyHours, setEveryHours] = useState(initial.everyHours);
  const [startTime, setStartTime] = useState(initial.startTime);
  const [endTime, setEndTime] = useState(initial.endTime);
  const [time, setTime] = useState(initial.time);
  const [weekday, setWeekday] = useState(initial.weekday);
  const [monthDay, setMonthDay] = useState(initial.monthDay);
  const [date, setDate] = useState(initial.date);
  const [chatTarget, setChatTarget] = useState(initial.chatTarget);

  const timeZone = useMemo(() => getLocalTimeZone(), []);

  const windowResult = useMemo(
    () => buildWindowCron({ everyHours, startTime, endTime }),
    [everyHours, startTime, endTime],
  );

  const standardCron = useMemo(() => {
    if (when === "every_few_hours") return "";
    return buildScheduleCron({ when, time, weekday, monthDay, date }).cron;
  }, [when, time, weekday, monthDay, date]);

  const standardValidation = useMemo(() => {
    if (when === "every_few_hours") return { valid: true, message: null as string | null };
    return validateScheduleForm({
      name,
      prompt: buildHeartbeatPrompt(extraInstructions),
      when,
      time,
      weekday,
      monthDay,
      date,
    });
  }, [when, name, extraInstructions, time, weekday, monthDay, date]);

  const valid =
    when === "every_few_hours"
      ? Boolean(name.trim()) && windowResult.ok
      : standardValidation.valid;

  const invalidMessage = useMemo(() => {
    if (when === "every_few_hours") {
      if (!name.trim()) return "Missing: name.";
      return windowResult.ok ? null : windowResult.error;
    }
    return standardValidation.message;
  }, [when, name, windowResult, standardValidation.message]);

  const summary = useMemo(() => {
    if (when === "every_few_hours") {
      return windowResult.ok ? windowResult.summary : "";
    }
    return formatScheduleSummary({ when, time, weekday, monthDay, date });
  }, [when, windowResult, time, weekday, monthDay, date]);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!valid || saving) return;
    void onSubmit({
      name,
      extraInstructions,
      when,
      everyHours,
      startTime,
      endTime,
      time,
      weekday,
      monthDay,
      date,
      chatTarget,
    });
  };

  const helperText = (
    <p className="text-[11.5px] leading-relaxed text-muted">
      Recurring times use this computer&apos;s local clock ({timeZone}); named-timezone recurrence
      is not supported by the current scheduler. A schedule starts an agent turn, not a timed work
      session; it does not enforce an end time. Heartbeats deliver in the selected chat only.
    </p>
  );

  return (
    <form
      onSubmit={handleSubmit}
      className="grid gap-4 rounded-xl border border-border bg-surface p-5"
    >
      <h2 className="text-[15px] font-semibold text-ink-900">Add a heartbeat</h2>

      <div className="grid gap-2 text-[12.5px] leading-relaxed text-muted">
        <p>
          Saving authorizes a model turn at these times using the instructions and destination
          below. Your companion&apos;s model may use credits.
        </p>
        <p>
          At the times you choose, your agent gets a quiet nudge to check in: look at its memory and
          recent chats, and reach out if there is something worth saying. Otherwise it stays quiet.
        </p>
      </div>

      <label className="grid gap-1.5">
        <span className="text-xs font-medium text-ink-700">Name</span>
        <input
          type="text"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Heartbeat"
          className="field"
        />
      </label>

      <label className="grid gap-1.5">
        <span className="text-xs font-medium text-ink-700">Extra instructions (optional)</span>
        <textarea
          rows={4}
          value={extraInstructions}
          onChange={(event) => setExtraInstructions(event.target.value)}
          placeholder="For example: remind me to drink water; don't message me after 10pm."
          className="field resize-y"
        />
      </label>

      <div className="grid gap-3">
        <label className="grid gap-1.5">
          <span className="text-xs font-medium text-ink-700">When</span>
          <select
            value={when}
            onChange={(event) => setWhen(event.target.value as HeartbeatWhenKind)}
            className="field"
          >
            <option value="every_few_hours">Every few hours</option>
            {RECURRENCE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        {when === "every_few_hours" ? (
          <div className="grid gap-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-ink-700">every</span>
                <select
                  value={everyHours}
                  onChange={(event) => setEveryHours(Number.parseInt(event.target.value, 10))}
                  className="field"
                >
                  {HEARTBEAT_INTERVAL_OPTIONS.map((hours) => (
                    <option key={hours} value={hours}>
                      {hours} hours
                    </option>
                  ))}
                </select>
              </label>

              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-ink-700">between</span>
                <input
                  type="time"
                  value={startTime}
                  onChange={(event) => setStartTime(event.target.value)}
                  className="field"
                />
              </label>

              <label className="grid gap-1.5">
                <span className="text-xs font-medium text-ink-700">and</span>
                <input
                  type="time"
                  value={endTime}
                  onChange={(event) => setEndTime(event.target.value)}
                  className="field"
                />
              </label>
            </div>

            {windowResult.ok ? (
              <p className="font-mono text-[11px] text-muted">Cron: {windowResult.cron}</p>
            ) : (
              <p className="text-xs text-error" role="alert">
                {windowResult.error}
              </p>
            )}

            {helperText}
          </div>
        ) : (
          <StandardRecurrenceControls
            when={when}
            time={time}
            weekday={weekday}
            monthDay={monthDay}
            date={date}
            cronPreview={standardCron}
            onTimeChange={setTime}
            onWeekdayChange={setWeekday}
            onMonthDayChange={setMonthDay}
            onDateChange={setDate}
            helperText={helperText}
          />
        )}
      </div>

      <ChatTargetSelect value={chatTarget} options={chatOptions} onChange={setChatTarget} />

      <FormFooter
        invalidMessage={invalidMessage}
        submitError={submitError}
        summary={summary}
        saving={saving}
        valid={valid}
        onCancel={onCancel}
      />
    </form>
  );
}

export function SchedulesPanel() {
  const isCloudOnly = useAppStore(selectIsCloudOnly);
  const agentId = useAppStore((state) => state.agentId);
  const conversations = useAppStore((state) => state.conversations);
  const activeId = useAppStore((state) => state.activeId);
  const refreshMonitorSchedules = useAppStore((state) => state.refreshMonitorSchedules);

  const [tasks, setTasks] = useState<CronTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [formMode, setFormMode] = useState<"closed" | "schedule" | "heartbeat">("closed");
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [runsByTask, setRunsByTask] = useState<Record<string, RunsState>>({});

  const chatOptions = useMemo(
    () => buildChatOptions(conversations, agentId, activeId),
    [conversations, agentId, activeId],
  );

  const conversationTitleById = useMemo(() => {
    const map = new Map<string, string>();
    for (const conv of conversations) {
      map.set(conv.id, conv.title.trim() || "Untitled chat");
    }
    return map;
  }, [conversations]);

  const load = useCallback(async () => {
    setError(null);
    const storeState = useAppStore.getState();
    if (selectIsCloudOnly(storeState)) {
      setError(cloudOnlyMessage("Schedules"));
      setTasks([]);
      return;
    }
    try {
      const currentAgentId = storeState.agentId;
      // No agent selected: empty list immediately — never hang on Loading.
      if (!currentAgentId) {
        setTasks([]);
        return;
      }
      setTasks(await window.bridge.listSchedules({ agentId: currentAgentId }));
    } catch (e) {
      const cloudOnly = selectIsCloudOnly(useAppStore.getState());
      setError(
        cloudOnly
          ? cloudOnlyMessage("Schedules")
          : e instanceof Error
            ? e.message
            : "Couldn't load schedules.",
      );
      setTasks((prev) => prev ?? []);
    }
  }, []);

  useEffect(() => {
    // Deferred off the effect body: load()'s first synchronous hop calls
    // setState (setError), which the set-state-in-effect rule cascades.
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load, agentId]);

  const loadRuns = useCallback(async (taskId: string, force = false) => {
    setRunsByTask((prev) => {
      const existing = prev[taskId];
      if (!force && existing && (existing.loading || existing.loaded)) {
        return prev;
      }
      return {
        ...prev,
        [taskId]: {
          loading: true,
          entries: existing?.entries ?? [],
          error: null,
          loaded: existing?.loaded ?? false,
        },
      };
    });

    try {
      const page = await window.bridge.listScheduleRuns({ taskId, limit: 5, offset: 0 });
      setRunsByTask((prev) => ({
        ...prev,
        [taskId]: {
          loading: false,
          entries: page.entries,
          error: null,
          loaded: true,
        },
      }));
    } catch (e) {
      setRunsByTask((prev) => ({
        ...prev,
        [taskId]: {
          loading: false,
          entries: prev[taskId]?.entries ?? [],
          error: e instanceof Error ? e.message : "Couldn't load run history.",
          loaded: true,
        },
      }));
    }
  }, []);

  const toggleExpanded = (taskId: string) => {
    const nextOpen = !expanded[taskId];
    setExpanded((prev) => ({ ...prev, [taskId]: nextOpen }));
    if (nextOpen && (!runsByTask[taskId] || !runsByTask[taskId].loaded)) {
      void loadRuns(taskId);
    }
  };

  const resolveConversationIdForSave = async (
    currentAgentId: string,
    chatTarget: string,
    scheduleName: string,
  ): Promise<string | undefined> => {
    if (chatTarget === MAIN_CHAT_OPTION) return undefined;
    if (chatTarget === NEW_CHAT_OPTION) {
      const created = await window.bridge.createScheduleConversation({
        agentId: currentAgentId,
        title: `Schedule: ${scheduleName.trim()}`,
      });
      return created.id;
    }
    return chatTarget;
  };

  const handleCreateSubmit = async (values: ScheduleFormValues) => {
    if (!agentId) return;
    setSaving(true);
    setFormError(null);
    try {
      const { cron, scheduledFor } = buildScheduleCron({
        when: values.when,
        time: values.time,
        weekday: values.weekday,
        monthDay: values.monthDay,
        date: values.date,
      });
      const recurring = values.when !== "once";
      const conversationId = await resolveConversationIdForSave(
        agentId,
        values.chatTarget,
        values.name,
      );
      await window.bridge.createSchedule({
        agentId,
        ...(conversationId ? { conversationId } : {}),
        name: values.name.trim(),
        description: "",
        cron,
        timezone: getLocalTimeZone(),
        recurring,
        prompt: values.prompt.trim(),
        ...(scheduledFor ? { scheduledFor } : {}),
      });
      setFormMode("closed");
      await load();
      void refreshMonitorSchedules();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't save schedule.");
    } finally {
      setSaving(false);
    }
  };

  const handleHeartbeatSubmit = async (values: HeartbeatFormValues) => {
    if (!agentId) return;
    setSaving(true);
    setFormError(null);
    try {
      let cron = "";
      let scheduledFor: string | undefined;
      let recurring = true;
      if (values.when === "every_few_hours") {
        const res = buildWindowCron({
          everyHours: values.everyHours,
          startTime: values.startTime,
          endTime: values.endTime,
        });
        if (!res.ok) throw new Error(res.error);
        cron = res.cron;
      } else {
        const built = buildScheduleCron({
          when: values.when,
          time: values.time,
          weekday: values.weekday,
          monthDay: values.monthDay,
          date: values.date,
        });
        cron = built.cron;
        scheduledFor = built.scheduledFor;
        recurring = values.when !== "once";
      }

      const conversationId = await resolveConversationIdForSave(
        agentId,
        values.chatTarget,
        values.name,
      );
      await window.bridge.createSchedule({
        agentId,
        ...(conversationId ? { conversationId } : {}),
        name: values.name.trim(),
        description: "",
        cron,
        timezone: getLocalTimeZone(),
        recurring,
        prompt: buildHeartbeatPrompt(values.extraInstructions),
        ...(scheduledFor ? { scheduledFor } : {}),
        kind: "heartbeat",
      });
      setFormMode("closed");
      await load();
      void refreshMonitorSchedules();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't save heartbeat.");
    } finally {
      setSaving(false);
    }
  };

  const handleEditSubmit = async (task: CronTask, values: ScheduleFormValues) => {
    if (!agentId) return;
    setSaving(true);
    setFormError(null);
    try {
      const { cron, scheduledFor } = buildScheduleCron({
        when: values.when,
        time: values.time,
        weekday: values.weekday,
        monthDay: values.monthDay,
        date: values.date,
      });
      const recurring = values.when !== "once";
      const conversationId = await resolveConversationIdForSave(
        agentId,
        values.chatTarget,
        values.name,
      );
      await window.bridge.updateSchedule({
        taskId: task.id,
        name: values.name.trim(),
        prompt: values.prompt.trim(),
        cron,
        timezone: getLocalTimeZone(),
        recurring,
        ...(conversationId ? { conversationId } : {}),
        ...(recurring ? { scheduledFor: null } : scheduledFor ? { scheduledFor } : {}),
      });
      setEditingTaskId(null);
      await load();
      void refreshMonitorSchedules();
    } catch (e) {
      setFormError(e instanceof Error ? e.message : "Couldn't update schedule.");
    } finally {
      setSaving(false);
    }
  };

  const act = async (taskId: string, op: "pause" | "resume" | "trigger", name: string) => {
    setBusy(taskId + op);
    setError(null);
    try {
      if (op === "pause") await window.bridge.pauseSchedule({ taskId });
      if (op === "resume") await window.bridge.resumeSchedule({ taskId });
      if (op === "trigger") await window.bridge.triggerSchedule({ taskId });
      await load();
      void refreshMonitorSchedules();
      if (op === "trigger" && expanded[taskId]) {
        void loadRuns(taskId, true);
      }
    } catch (e) {
      setError(`${name}: ${e instanceof Error ? e.message : "action failed"}`);
    } finally {
      setBusy(null);
    }
  };

  const remove = async (taskId: string, name: string) => {
    if (!window.confirm(`Delete schedule "${name}"? This cannot be undone.`)) return;
    setBusy(taskId + "delete");
    setError(null);
    try {
      await window.bridge.deleteSchedule({ taskId });
      await load();
      void refreshMonitorSchedules();
    } catch (e) {
      setError(`${name}: ${e instanceof Error ? e.message : "delete failed"}`);
    } finally {
      setBusy(null);
    }
  };

  if (isCloudOnly) {
    return <p className="py-3 text-sm text-muted">{cloudOnlyMessage("Schedules")}</p>;
  }

  if (tasks === null) {
    return <p className="py-3 text-sm text-muted">Loading schedules…</p>;
  }

  return (
    <div className="grid gap-4">
      {formMode === "closed" && (
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={!agentId}
            onClick={() => {
              setFormError(null);
              setEditingTaskId(null);
              setFormMode("schedule");
            }}
            className="button-primary px-4 py-1.5 text-[13px]"
          >
            New schedule
          </button>
          <button
            type="button"
            disabled={!agentId}
            onClick={() => {
              setFormError(null);
              setEditingTaskId(null);
              setFormMode("heartbeat");
            }}
            className="button-secondary px-4 py-1.5 text-[13px]"
          >
            Add a heartbeat
          </button>
        </div>
      )}

      {formMode === "schedule" && (
        <ScheduleFormCard
          heading="New schedule"
          initialValues={defaultFormValues()}
          chatOptions={chatOptions}
          saving={saving}
          submitError={formError}
          onCancel={() => {
            setFormMode("closed");
            setFormError(null);
          }}
          onSubmit={handleCreateSubmit}
        />
      )}

      {formMode === "heartbeat" && (
        <HeartbeatFormCard
          chatOptions={chatOptions}
          saving={saving}
          submitError={formError}
          onCancel={() => {
            setFormMode("closed");
            setFormError(null);
          }}
          onSubmit={handleHeartbeatSubmit}
        />
      )}

      {error && (
        <p className="text-sm text-error" role="alert">
          {error}
        </p>
      )}

      {tasks.length === 0 && !error && formMode === "closed" && (
        <p className="py-1 text-sm text-muted">No schedules yet.</p>
      )}

      {tasks.length > 0 && (
        <div className="grid gap-2.5">
          {tasks.map((task) => {
            const isPausedOrCancelled = task.status === "paused" || task.status === "cancelled";
            const showStatusBadge =
              task.status !== undefined && task.status !== "active";
            const isExpanded = Boolean(expanded[task.id]);
            const runsState = runsByTask[task.id];
            const isEditing = editingTaskId === task.id;
            const targetLabel =
              !task.conversation_id || task.conversation_id === "new" || task.conversation_id === "default"
                ? "Main chat"
                : (conversationTitleById.get(task.conversation_id) ?? task.conversation_id);

            if (isEditing) {
              return (
                <ScheduleFormCard
                  key={task.id}
                  heading={`Edit "${task.name}"`}
                  initialValues={inferFormValuesFromTask(task)}
                  chatOptions={chatOptions}
                  saving={saving}
                  submitError={formError}
                  onCancel={() => {
                    setEditingTaskId(null);
                    setFormError(null);
                  }}
                  onSubmit={(values) => handleEditSubmit(task, values)}
                />
              );
            }

            return (
              <div
                key={task.id}
                className="rounded-xl border border-border bg-surface px-4 py-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className="truncate text-[14px] font-semibold text-ink-900">
                        {task.name}
                      </span>
                      {task.kind === "heartbeat" && (
                        <span className="shrink-0 rounded-md bg-surface-tertiary px-2 py-0.5 text-[11px] font-medium text-muted">
                          Heartbeat
                        </span>
                      )}
                      {showStatusBadge && (
                        <span className="shrink-0 rounded-md bg-surface-tertiary px-2 py-0.5 text-[11px] font-medium text-muted">
                          {task.status}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-[13px] text-muted">
                      {cronToHuman(task.cron, {
                        recurring: task.recurring,
                        scheduledFor: task.scheduled_for,
                      })}
                    </div>
                    <div className="mt-0.5 truncate text-[12px] text-muted">
                      {formatLastRunLine(task)}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void act(task.id, "trigger", task.name)}
                      className="button-secondary px-3.5 py-1 text-xs"
                    >
                      Run now
                    </button>
                    {isPausedOrCancelled ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act(task.id, "resume", task.name)}
                        className="button-secondary px-3.5 py-1 text-xs"
                      >
                        Resume
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void act(task.id, "pause", task.name)}
                        className="button-secondary px-3.5 py-1 text-xs"
                      >
                        Pause
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2.5">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpanded(task.id)}
                    className="inline-flex items-center gap-1.5 text-xs text-muted transition-colors hover:text-ink-900"
                  >
                    <span aria-hidden="true" className="text-[10px]">
                      {isExpanded ? "▼" : "▶"}
                    </span>
                    <span>Message and history</span>
                  </button>

                  {isExpanded && (
                    <div className="mt-3 grid gap-3 border-t border-border/60 pt-3 text-xs">
                      <div className="grid gap-1">
                        <div className="font-medium text-ink-700">Message</div>
                        <p className="whitespace-pre-wrap break-words text-ink-800">
                          {task.prompt?.trim() || "(no message)"}
                        </p>
                        <div className="text-[11px] text-muted">
                          Chat: {targetLabel}
                          {task.timezone ? ` · ${task.timezone}` : ""}
                        </div>
                      </div>

                      <div className="grid gap-1.5">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-ink-700">Recent runs</span>
                          <button
                            type="button"
                            onClick={() => void loadRuns(task.id, true)}
                            className="text-[11px] text-muted hover:text-ink-900"
                          >
                            Refresh
                          </button>
                        </div>

                        {runsState?.loading ? (
                          <div className="flex items-center gap-2 text-muted">
                            <Spinner className="h-3.5 w-3.5" />
                            <span>Loading runs…</span>
                          </div>
                        ) : runsState?.error ? (
                          <p className="text-error">{runsState.error}</p>
                        ) : !runsState || runsState.entries.length === 0 ? (
                          <p className="text-muted">No run history yet.</p>
                        ) : (
                          <ul className="grid gap-1">
                            {runsState.entries.map((entry, idx) => {
                              const when = new Date(entry.ts).toLocaleString();
                              const outcome = entry.outcome ?? entry.status ?? entry.action;
                              return (
                                <li
                                  key={entry.runId ?? `${entry.ts}-${idx}`}
                                  className="flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-surface-secondary px-2.5 py-1.5"
                                >
                                  <span className="text-ink-800">{when}</span>
                                  <span className="text-muted">
                                    {outcome}
                                    {entry.error ? ` — ${entry.error}` : ""}
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </div>

                      <div className="flex items-center justify-end gap-3 pt-1">
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => {
                            setFormMode("closed");
                            setFormError(null);
                            setEditingTaskId(task.id);
                          }}
                          className="text-xs text-muted hover:text-ink-900 disabled:opacity-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void remove(task.id, task.name)}
                          className="text-xs text-error hover:opacity-80 disabled:opacity-50"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
