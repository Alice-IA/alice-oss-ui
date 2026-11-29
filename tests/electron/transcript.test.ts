import { describe, expect, it } from "vitest";
import type { LettaConversationMessage } from "@letta-ai/letta-agent-sdk";
import {
  describeError,
  extractUsageStats,
  mergeHistory,
  projectHistory,
  rowIdentity,
  toChatRow,
} from "../../src/electron/libs/transcript";
import { rowIdentity as uiRowIdentity } from "../../src/ui/lib/rows";
import type { ChatRow } from "../../src/electron/types";

/** A saved history page, newest first, the way the API returns it. */
function page(...messages: Array<Record<string, unknown>>): LettaConversationMessage[] {
  return messages
    .map((message, index) => ({
      id: `message-${index}`,
      date: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
      ...message,
    }))
    .reverse() as unknown as LettaConversationMessage[];
}

describe("describeError", () => {
  it("digs the readable message out of nested JSON", () => {
    const raw = JSON.stringify({
      error: {
        error: {
          type: "local_backend_error",
          message: '402: {"message":"Payment required. Visit your billing tab.","code":"payment_required"}',
          detail: '402: {"message":"Payment required. Visit your billing tab.","code":"payment_required"}',
        },
      },
    });
    expect(describeError(raw)).toBe("Payment required. Visit your billing tab.");
  });

  it("returns plain messages unchanged, including ones with brackets", () => {
    expect(describeError(new Error("Connection refused"))).toBe("Connection refused");
    expect(describeError("Unexpected token { in config")).toBe("Unexpected token { in config");
  });

  it("never returns an empty message", () => {
    expect(describeError("")).toBe("Something went wrong.");
    expect(describeError(undefined)).toBe("Something went wrong.");
  });
});

describe("toChatRow", () => {
  it("removes injected system reminders from user messages", () => {
    const row = toChatRow({
      kind: "user",
      key: "user:otid:o1",
      otid: "o1",
      text: "<system-reminder>\nDevice info\n</system-reminder>\n\nFix the bug",
    });
    expect(row).toEqual({ kind: "user", key: "user:otid:o1", otid: "o1", text: "Fix the bug" });
  });

  it("removes the exact <attached-image name=\"image.png\" /> marker and leading blank lines", () => {
    const row = toChatRow({
      kind: "user",
      key: "user:otid:o2",
      otid: "o2",
      text: '<attached-image name="image.png" />\n\nWhat is in this screenshot?',
    });
    expect(row).toEqual({
      kind: "user",
      key: "user:otid:o2",
      otid: "o2",
      text: "What is in this screenshot?",
    });
  });

  it("removes single-quoted, underscore, and non-self-closing attachment marker variants", () => {
    const row = toChatRow({
      kind: "user",
      key: "user:otid:o3",
      otid: "o3",
      text: "<attached-image name='first.png' />\n<attached_image name='second.jpg'>\n<attached_image name=\"third.png\"></attached_image>\n\nDescribe these",
    });
    expect(row).toEqual({
      kind: "user",
      key: "user:otid:o3",
      otid: "o3",
      text: "Describe these",
    });
  });

  it("collapses whitespace cleanly when an attachment marker sits between two paragraphs", () => {
    const row = toChatRow({
      kind: "user",
      key: "user:otid:o4",
      otid: "o4",
      text: 'First paragraph.\n\n<attached-image name="image.png" />\n\nSecond paragraph.',
    });
    expect(row).toEqual({
      kind: "user",
      key: "user:otid:o4",
      otid: "o4",
      text: "First paragraph.\n\nSecond paragraph.",
    });
  });

  it("clips very long tool output", () => {
    const row = toChatRow({
      kind: "tool_call",
      key: "tool_call:id:t1",
      toolCallId: "t1",
      toolName: "Bash",
      toolInput: { command: "cat big" },
      argumentsComplete: true,
      status: "complete",
      result: { content: "x".repeat(25_000), isError: false },
    });
    expect(row.kind === "tool_call" && row.result?.content.length).toBeLessThan(21_000);
    expect(row.kind === "tool_call" && row.result?.content).toContain("more characters");
  });
});

describe("projectHistory", () => {
  it("rebuilds a turn in order and pairs each tool call with its result", () => {
    const rows = projectHistory(
      page(
        { message_type: "user_message", otid: "o1", content: "list files" },
        {
          message_type: "approval_request_message",
          tool_call: { tool_call_id: "t1", name: "Bash", arguments: '{"command":"ls"}' },
        },
        { message_type: "tool_return_message", tool_call_id: "t1", tool_return: "a.txt", status: "success" },
        { message_type: "assistant_message", content: "One file: a.txt" },
      ),
    );

    expect(rows.map((row) => row.kind)).toEqual(["user", "tool_call", "assistant"]);
    expect(rows[1]).toMatchObject({
      toolName: "Bash",
      toolInput: { command: "ls" },
      status: "complete",
      result: { content: "a.txt", isError: false },
    });
  });

  it("shows a tool call the user denied as failed, not as still running", () => {
    const rows = projectHistory(
      page(
        { message_type: "user_message", otid: "o1", content: "delete it" },
        {
          message_type: "approval_request_message",
          tool_call: { tool_call_id: "t1", name: "Bash", arguments: '{"command":"rm x"}' },
        },
        {
          message_type: "approval_response_message",
          approvals: [{ type: "approval", tool_call_id: "t1", approve: false }],
        },
      ),
    );
    expect(rows.find((row) => row.kind === "tool_call")).toMatchObject({
      status: "complete",
      result: { isError: true },
    });
  });

  it("drops user messages that were only a system reminder", () => {
    const rows = projectHistory(
      page({
        message_type: "user_message",
        otid: "o1",
        content: "<system-reminder>context only</system-reminder>",
      }),
    );
    expect(rows).toEqual([]);
  });

  it("drops assistant messages whose trimmed text is exactly HEARTBEAT_OK", () => {
    const rows = projectHistory(
      page(
        { message_type: "assistant_message", content: "  HEARTBEAT_OK\n" },
        {
          message_type: "approval_request_message",
          tool_call: { tool_call_id: "t1", name: "Bash", arguments: '{"command":"ls"}' },
        },
        { message_type: "tool_return_message", tool_call_id: "t1", tool_return: "ok", status: "success" },
      ),
    );
    expect(rows.map((r) => r.kind)).toEqual(["tool_call"]);
  });

  it("keeps messages that contain HEARTBEAT_OK mid-sentence untouched", () => {
    const rows = projectHistory(
      page({
        message_type: "assistant_message",
        content: "All checks passed; HEARTBEAT_OK is only used when silent.",
      }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "assistant",
      text: "All checks passed; HEARTBEAT_OK is only used when silent.",
    });
  });

  it("extracts base64 image attachments and dimensions from user history messages", () => {
    // Minimal valid 24-byte PNG header with width=1400, height=769
    const pngHeader = Buffer.alloc(24);
    pngHeader.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    pngHeader.writeUInt32BE(1400, 16);
    pngHeader.writeUInt32BE(769, 20);
    const data = pngHeader.toString("base64");

    const rows = projectHistory(
      page({
        message_type: "user_message",
        otid: "o-img",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/png", data } },
          { type: "text", text: "Check this layout" },
        ],
      }),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "user",
      otid: "o-img",
      text: "Check this layout",
      attachments: [
        {
          mediaType: "image/png",
          data,
          width: 1400,
          height: 769,
        },
      ],
    });
  });

  it("strips attachment markers and records missingAttachmentCount when image bytes are absent", () => {
    const rows = projectHistory(
      page({
        message_type: "user_message",
        otid: "o-missing",
        content: '<attached-image name="a.png" />\n<attached_image name=\'b.jpg\' />\n\nCompare these',
      }),
    );

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "user",
      otid: "o-missing",
      text: "Compare these",
      missingAttachmentCount: 2,
    });
  });
});

describe("mergeHistory", () => {
  const user: ChatRow = { kind: "user", key: "user:otid:o1", otid: "o1", text: "hi" };
  const live: ChatRow = { kind: "assistant", key: "assistant:uuid:a2", text: "streaming" };

  it("keeps live rows after history without repeating shared ones", () => {
    expect(mergeHistory([user], [user, live])).toEqual([user, live]);
  });

  it("identifies rows the same way the UI does", () => {
    for (const row of [user, live]) expect(rowIdentity(row)).toBe(uiRowIdentity(row));
  });
});

describe("extractUsageStats", () => {
  it("extracts context_tokens, prompt_tokens, and completion_tokens from usage_statistics stream events", () => {
    expect(
      extractUsageStats({
        type: "stream_event",
        uuid: "u1",
        event: {
          message_type: "usage_statistics",
          context_tokens: 12_400,
          prompt_tokens: 9000,
          completion_tokens: 3400,
        },
      }),
    ).toEqual({ contextTokens: 12_400, promptTokens: 9000, completionTokens: 3400 });
  });

  it("extracts all three usage fields from result messages carrying usage", () => {
    expect(
      extractUsageStats({
        type: "result",
        success: true,
        usage: { context_tokens: 4200, prompt_tokens: 3100, completion_tokens: 615 },
      }),
    ).toEqual({ contextTokens: 4200, promptTokens: 3100, completionTokens: 615 });
  });

  it("rejects negative or non-finite values and ignores non-usage messages", () => {
    expect(
      extractUsageStats({
        type: "stream_event",
        uuid: "u2",
        event: {
          message_type: "usage_statistics",
          context_tokens: null,
          prompt_tokens: -5,
          completion_tokens: Number.NaN,
        },
      }),
    ).toEqual({ contextTokens: null, promptTokens: null, completionTokens: null });
    expect(extractUsageStats({ type: "assistant", content: "hi" })).toBeUndefined();
  });
});
