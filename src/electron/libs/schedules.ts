/**
 * Schedules (cron) via the app-server protocol:
 * list/add/update/runs/pause/resume/delete/trigger.
 * Schedules speak the app-server control protocol (control.ts): any mode
 * with an app-server — local AND remote-env — works. Cloud-only mode has
 * no app-server; the panel surfaces that error honestly.
 */
import { request } from "./control.js";
import { getScheduleKinds, setScheduleKind } from "./settings.js";

export type CronTaskStatus = "active" | "paused" | "fired" | "missed" | "cancelled";
export type CronRunOutcome = "queued" | "missed" | "failed" | "skipped";

export interface CronTask {
  id: string;
  name: string;
  description: string;
  cron: string;
  timezone?: string | null;
  recurring: boolean;
  prompt?: string;
  scheduled_for?: string | null;
  conversation_id?: string;
  agent_id?: string;
  /** "active" | "paused" | "fired" | "missed" | "cancelled" — the wire uses status, not a paused boolean. */
  status?: string;
  created_at?: string;
  last_fired_at?: string | null;
  fire_count?: number;
  cancel_reason?: string | null;
  last_run_at?: string | null;
  last_run_outcome?: CronRunOutcome | string | null;
  last_run_reason?: string | null;
  last_run_error?: string | null;
  fired_at?: string | null;
  /** Local-only classification from app settings (not stored on the server). */
  kind?: "heartbeat";
}

export interface CronRunLogEntry {
  ts: number;
  jobId: string;
  action: "finished";
  status?: "ok" | "error" | "skipped";
  outcome?: CronRunOutcome;
  reason?: string;
  error?: string;
  summary?: string;
  agentId?: string;
  conversationId?: string;
  runId?: string;
  runAtMs?: number;
  scheduledFor?: string | null;
  firedAt?: string;
}

export interface CronRunLogPage {
  entries: CronRunLogEntry[];
  total: number;
  offset: number;
  limit: number;
  hasMore: boolean;
  nextOffset: number | null;
}

export interface CreateScheduleInput {
  agentId: string;
  conversationId?: string;
  name: string;
  description?: string;
  cron: string;
  timezone?: string;
  recurring: boolean;
  prompt: string;
  scheduledFor?: string | null;
  kind?: "heartbeat";
}

export interface ListScheduleRunsOptions {
  limit?: number;
  offset?: number;
}

export interface UpdateScheduleInput {
  taskId: string;
  name?: string;
  description?: string;
  conversationId?: string;
  cron?: string;
  timezone?: string;
  recurring?: boolean;
  prompt?: string;
  scheduledFor?: string | null;
}

export async function listSchedules(agentId: string): Promise<CronTask[]> {
  const reply = await request<{ type: string; request_id?: string; success?: boolean; tasks?: CronTask[] }>("cron_list", { agent_id: agentId });
  const kinds = getScheduleKinds();
  return (reply.tasks ?? []).map((task) =>
    kinds[task.id]?.kind === "heartbeat" ? { ...task, kind: "heartbeat" } : task,
  );
}

export async function createSchedule(input: CreateScheduleInput): Promise<CronTask> {
  const agentId = input.agentId?.trim() ?? "";
  const name = input.name?.trim() ?? "";
  const prompt = input.prompt?.trim() ?? "";
  const cron = input.cron?.trim() ?? "";

  if (!agentId) throw new Error("Agent id is required.");
  if (!name) throw new Error("Schedule name is required.");
  if (!prompt) throw new Error("Schedule message is required.");
  if (!cron) throw new Error("Schedule cron expression is required.");

  const body: Record<string, unknown> = {
    agent_id: agentId,
    name,
    description: input.description?.trim() ?? "",
    cron,
    recurring: input.recurring,
    prompt,
  };
  if (input.conversationId !== undefined && input.conversationId.trim() !== "") {
    body.conversation_id = input.conversationId.trim();
  }
  if (input.timezone !== undefined && input.timezone.trim() !== "") {
    body.timezone = input.timezone.trim();
  }
  if (input.scheduledFor !== undefined) {
    body.scheduled_for = input.scheduledFor;
  }

  const reply = await request<{
    type: string;
    request_id?: string;
    success?: boolean;
    task?: CronTask;
  }>("cron_add", body);
  if (!reply.task) throw new Error("Server did not return created schedule.");
  if (input.kind === "heartbeat") {
    setScheduleKind(reply.task.id, { kind: "heartbeat" });
    return { ...reply.task, kind: "heartbeat" };
  }
  return reply.task;
}

export async function listScheduleRuns(
  taskId: string,
  options?: ListScheduleRunsOptions,
): Promise<CronRunLogPage> {
  const trimmedTaskId = taskId?.trim() ?? "";
  if (!trimmedTaskId) throw new Error("Task id is required.");

  const body: Record<string, unknown> = { task_id: trimmedTaskId };
  if (options?.limit !== undefined) body.limit = options.limit;
  if (options?.offset !== undefined) body.offset = options.offset;

  const reply = await request<{
    type: string;
    request_id?: string;
    success?: boolean;
    page?: CronRunLogPage;
  }>("cron_runs", body);
  return (
    reply.page ?? {
      entries: [],
      total: 0,
      offset: options?.offset ?? 0,
      limit: options?.limit ?? 20,
      hasMore: false,
      nextOffset: null,
    }
  );
}

export async function updateSchedule(input: UpdateScheduleInput): Promise<CronTask> {
  const taskId = input.taskId?.trim() ?? "";
  if (!taskId) throw new Error("Task id is required.");

  const body: Record<string, unknown> = { task_id: taskId };
  if (input.name !== undefined) {
    const trimmed = input.name.trim();
    if (!trimmed) throw new Error("Schedule name cannot be empty.");
    body.name = trimmed;
  }
  if (input.description !== undefined) body.description = input.description.trim();
  if (input.conversationId !== undefined && input.conversationId.trim() !== "") {
    body.conversation_id = input.conversationId.trim();
  }
  if (input.cron !== undefined) {
    const trimmed = input.cron.trim();
    if (!trimmed) throw new Error("Schedule cron expression cannot be empty.");
    body.cron = trimmed;
  }
  if (input.timezone !== undefined && input.timezone.trim() !== "") {
    body.timezone = input.timezone.trim();
  }
  if (input.recurring !== undefined) body.recurring = input.recurring;
  if (input.prompt !== undefined) {
    const trimmed = input.prompt.trim();
    if (!trimmed) throw new Error("Schedule message cannot be empty.");
    body.prompt = trimmed;
  }
  if (input.scheduledFor !== undefined) body.scheduled_for = input.scheduledFor;

  const reply = await request<{
    type: string;
    request_id?: string;
    success?: boolean;
    task?: CronTask;
  }>("cron_update", body);
  if (!reply.task) throw new Error("Server did not return updated schedule.");
  return reply.task;
}

export async function createScheduleConversation(input: {
  agentId: string;
  title: string;
}): Promise<{ id: string; title: string }> {
  const agentId = input.agentId?.trim() ?? "";
  if (!agentId) throw new Error("Agent id is required.");
  const title = input.title.trim() || "Scheduled chat";

  const reply = await request<{
    type: string;
    request_id?: string;
    success?: boolean;
    conversation?: { id?: string; summary?: string | null } | null;
  }>("conversation_create", {
    body: {
      agent_id: agentId,
      summary: title,
    },
  });

  const id = reply.conversation?.id;
  if (!id) throw new Error("Server did not return created conversation.");
  return { id, title: reply.conversation?.summary?.trim() || title };
}

export async function pauseSchedule(taskId: string): Promise<void> {
  await request("cron_pause", { task_id: taskId });
}

export async function resumeSchedule(taskId: string): Promise<void> {
  await request("cron_resume", { task_id: taskId });
}

export async function deleteSchedule(taskId: string): Promise<void> {
  await request("cron_delete", { task_id: taskId });
  setScheduleKind(taskId, null);
}

export async function triggerSchedule(taskId: string): Promise<void> {
  await request("cron_trigger", { task_id: taskId });
}

/** Group the agent's schedules by conversation id — powers the per-conversation
 *  monitor badge (an active schedule attached to THIS chat). */
export async function schedulesByConversation(agentId: string): Promise<
  Record<string, Array<{ id: string; name: string; status?: string }>>
> {
  const tasks = await listSchedules(agentId);
  const byConv: Record<string, Array<{ id: string; name: string; status?: string }>> = {};
  for (const task of tasks) {
    if (!task.conversation_id) continue;
    // Badges count LIVE schedules only: terminal ones (fired/cancelled/
    // missed husks) would render a permanent count linking to nothing
    // alive. Same status field live-probed in #17.
    if (task.status !== undefined && task.status !== "active" && task.status !== "paused") continue;
    (byConv[task.conversation_id] ??= []).push({
      id: task.id,
      name: task.name,
      status: task.status,
    });
  }
  return byConv;
}
