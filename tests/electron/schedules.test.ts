import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const userDataDir = mkdtempSync(join(tmpdir(), "alice-schedules-test-"));

vi.mock("electron", () => ({
  app: { getPath: () => userDataDir },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (v: string) => Buffer.from(v),
    decryptString: (v: Buffer) => v.toString(),
  },
}));

const requestRaw = vi.fn();
let requestCounter = 0;

vi.mock("@letta-ai/letta-code/app-server-client", () => ({
  createAppServerClient: () => ({
    connect: vi.fn(async () => ({
      onMessage: () => () => undefined,
      onDisconnect: () => () => undefined,
      nextRequestId: (prefix: string) => `${prefix}-${++requestCounter}`,
      requestRaw,
      sendRaw: vi.fn(),
      info: vi.fn(async () => ({ backend: "local" })),
      close: vi.fn(async () => undefined),
    })),
  }),
}));

const control = await import("../../src/electron/libs/control");
const schedules = await import("../../src/electron/libs/schedules");

describe("electron schedules protocol helpers", () => {
  beforeEach(() => {
    requestRaw.mockReset();
    requestCounter = 0;
    control.setControlTarget({ url: "ws://127.0.0.1:4500" });
  });

  it("rejects empty name, prompt, or cron before sending cron_add", async () => {
    await expect(
      schedules.createSchedule({
        agentId: "agent-1",
        name: "   ",
        cron: "0 9 * * *",
        recurring: true,
        prompt: "Hello",
      }),
    ).rejects.toThrow(/name/i);

    await expect(
      schedules.createSchedule({
        agentId: "agent-1",
        name: "Morning",
        cron: "0 9 * * *",
        recurring: true,
        prompt: "   ",
      }),
    ).rejects.toThrow(/message/i);

    await expect(
      schedules.createSchedule({
        agentId: "agent-1",
        name: "Morning",
        cron: "  ",
        recurring: true,
        prompt: "Hello",
      }),
    ).rejects.toThrow(/cron/i);

    expect(requestRaw).not.toHaveBeenCalled();
  });

  it("sends cron_add with timezone and omits conversation_id when not provided", async () => {
    const createdTask = {
      id: "task-1",
      agent_id: "agent-1",
      conversation_id: "new",
      name: "Morning check-in",
      description: "",
      cron: "0 9 * * *",
      timezone: "America/Mexico_City",
      recurring: true,
      prompt: "Check calendar",
      status: "active",
    };
    requestRaw.mockResolvedValueOnce({
      type: "cron_add_response",
      request_id: "cron_add-1",
      success: true,
      task: createdTask,
    });

    const result = await schedules.createSchedule({
      agentId: "agent-1",
      name: "Morning check-in",
      description: "",
      cron: "0 9 * * *",
      timezone: "America/Mexico_City",
      recurring: true,
      prompt: "Check calendar",
    });

    expect(result).toEqual(createdTask);
    expect(requestRaw).toHaveBeenCalledTimes(1);
    const sent = requestRaw.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent.type).toBe("cron_add");
    expect(sent.agent_id).toBe("agent-1");
    expect(sent.timezone).toBe("America/Mexico_City");
    expect(sent.recurring).toBe(true);
    expect("conversation_id" in sent).toBe(false);
  });

  it("sends cron_add with scheduled_for and conversation_id for one-off schedules", async () => {
    requestRaw.mockResolvedValueOnce({
      type: "cron_add_response",
      request_id: "cron_add-1",
      success: true,
      task: {
        id: "task-2",
        name: "One-off",
        description: "",
        cron: "30 14 28 11 *",
        recurring: false,
        conversation_id: "conv-99",
      },
    });

    await schedules.createSchedule({
      agentId: "agent-1",
      conversationId: "conv-99",
      name: "One-off",
      description: "",
      cron: "30 14 28 11 *",
      timezone: "America/Chicago",
      recurring: false,
      prompt: "Remind me",
      scheduledFor: "2026-11-28T20:30:00.000Z",
    });

    const sent = requestRaw.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(sent.conversation_id).toBe("conv-99");
    expect(sent.recurring).toBe(false);
    expect(sent.scheduled_for).toBe("2026-11-28T20:30:00.000Z");
  });

  it("calls cron_runs with limit and offset", async () => {
    const page = {
      entries: [{ ts: 1700000000000, jobId: "task-1", action: "finished", outcome: "queued" }],
      total: 1,
      offset: 0,
      limit: 5,
      hasMore: false,
      nextOffset: null,
    };
    requestRaw.mockResolvedValueOnce({
      type: "cron_runs_response",
      request_id: "cron_runs-1",
      success: true,
      page,
    });

    const result = await schedules.listScheduleRuns("task-1", { limit: 5, offset: 0 });
    expect(result).toEqual(page);
    expect(requestRaw.mock.calls[0]?.[0]).toMatchObject({
      type: "cron_runs",
      task_id: "task-1",
      limit: 5,
      offset: 0,
    });
  });

  it("calls cron_update for editing an existing schedule", async () => {
    requestRaw.mockResolvedValueOnce({
      type: "cron_update_response",
      request_id: "cron_update-1",
      success: true,
      task: {
        id: "task-1",
        name: "Updated",
        description: "",
        cron: "0 10 * * *",
        recurring: true,
      },
    });

    const updated = await schedules.updateSchedule({
      taskId: "task-1",
      name: "Updated",
      cron: "0 10 * * *",
    });
    expect(updated.name).toBe("Updated");
    expect(requestRaw.mock.calls[0]?.[0]).toMatchObject({
      type: "cron_update",
      task_id: "task-1",
      name: "Updated",
      cron: "0 10 * * *",
    });
  });

  it("creates a labeled conversation via conversation_create", async () => {
    requestRaw.mockResolvedValueOnce({
      type: "conversation_create_response",
      request_id: "conversation_create-1",
      success: true,
      conversation: {
        id: "conv-new-1",
        summary: "Schedule: Morning check-in",
      },
    });

    const conv = await schedules.createScheduleConversation({
      agentId: "agent-1",
      title: "Schedule: Morning check-in",
    });

    expect(conv).toEqual({
      id: "conv-new-1",
      title: "Schedule: Morning check-in",
    });
    expect(requestRaw.mock.calls[0]?.[0]).toMatchObject({
      type: "conversation_create",
      body: {
        agent_id: "agent-1",
        summary: "Schedule: Morning check-in",
      },
    });
  });

  it("tracks heartbeat kind in local settings without sending kind in cron_add and cleans up on delete", async () => {
    const hbTask = {
      id: "hb-1",
      agent_id: "agent-1",
      conversation_id: "new",
      name: "Heartbeat",
      description: "",
      cron: "0 9-22/4 * * *",
      timezone: "America/Mexico_City",
      recurring: true,
      prompt: "Quiet check-in",
      status: "active",
    };
    const cliTask = {
      id: "cli-1",
      agent_id: "agent-1",
      conversation_id: "new",
      name: "CLI schedule",
      description: "",
      cron: "0 9 * * *",
      timezone: "UTC",
      recurring: true,
      prompt: "From CLI",
      status: "active",
    };

    requestRaw.mockResolvedValueOnce({
      type: "cron_add_response",
      request_id: "cron_add-1",
      success: true,
      task: hbTask,
    });

    const created = await schedules.createSchedule({
      agentId: "agent-1",
      name: "Heartbeat",
      cron: "0 9-22/4 * * *",
      timezone: "America/Mexico_City",
      recurring: true,
      prompt: "Quiet check-in",
      kind: "heartbeat",
    });

    expect(created.kind).toBe("heartbeat");
    const sent = requestRaw.mock.calls[0]?.[0] as Record<string, unknown>;
    expect("kind" in sent).toBe(false);

    requestRaw.mockResolvedValueOnce({
      type: "cron_list_response",
      request_id: "cron_list-2",
      success: true,
      tasks: [hbTask, cliTask],
    });

    const listed = await schedules.listSchedules("agent-1");
    expect(listed.find((t) => t.id === "hb-1")?.kind).toBe("heartbeat");
    expect(listed.find((t) => t.id === "cli-1")?.kind).toBeUndefined();

    requestRaw.mockResolvedValueOnce({
      type: "cron_delete_response",
      request_id: "cron_delete-3",
      success: true,
      found: true,
    });

    await schedules.deleteSchedule("hb-1");

    requestRaw.mockResolvedValueOnce({
      type: "cron_list_response",
      request_id: "cron_list-4",
      success: true,
      tasks: [hbTask],
    });
    const afterDelete = await schedules.listSchedules("agent-1");
    expect(afterDelete[0]?.kind).toBeUndefined();
  });
});

afterAll(() => {
  rmSync(userDataDir, { recursive: true, force: true });
});
