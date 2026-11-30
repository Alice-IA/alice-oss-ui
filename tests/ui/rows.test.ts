import { describe, expect, it } from "vitest";
import {
  isAgentBlockStart,
  isResolvedAndPermittedToolCall,
  mergeHistory,
  mergeTail,
  optimisticUserRow,
  rowIdentity,
  shouldShowContextGauge,
  upsertRows,
  visibleTranscriptRows,
} from "../../src/ui/lib/rows";
import type { ChatRow } from "../../src/ui/types";

const text = (kind: "user" | "assistant" | "reasoning", key: string, value: string, otid?: string): ChatRow => ({
  kind,
  key,
  text: value,
  ...(otid ? { otid } : {}),
});

const tool = (id: string, status: "streaming" | "ready" | "complete" = "ready"): ChatRow => ({
  kind: "tool_call",
  key: `tool_call:id:${id}`,
  toolCallId: id,
  toolName: "Bash",
  toolInput: {},
  status,
});

describe("rowIdentity", () => {
  it("uses the otid for text rows that have one", () => {
    expect(rowIdentity(text("user", "user:uuid:abc", "hi", "o1"))).toBe("user:otid:o1");
  });

  it("keeps rows of different kinds apart when they share an otid", () => {
    expect(rowIdentity(text("assistant", "a", "x", "o1"))).not.toBe(
      rowIdentity(text("reasoning", "b", "y", "o1")),
    );
  });

  it("falls back to the key, and always uses the key for tool calls", () => {
    expect(rowIdentity(text("assistant", "assistant:uuid:1", "x"))).toBe("assistant:uuid:1");
    expect(rowIdentity(tool("t1"))).toBe("tool_call:id:t1");
  });
});

describe("upsertRows", () => {
  it("appends new rows in the order they arrive", () => {
    const rows = upsertRows([text("user", "u1", "hi")], [tool("t1"), text("assistant", "a1", "yo")]);
    expect(rows.map((row) => row.key)).toEqual(["u1", "tool_call:id:t1", "a1"]);
  });

  it("replaces a row in place when it is sent again", () => {
    const rows = upsertRows(
      [text("user", "u1", "hi"), text("assistant", "a1", "He"), tool("t1", "streaming")],
      [text("assistant", "a1", "Hello"), tool("t1", "complete")],
    );
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ key: "a1", text: "Hello" });
    expect(rows[2]).toMatchObject({ status: "complete" });
  });

  it("does not change the list it was given", () => {
    const original = [text("user", "u1", "hi")];
    upsertRows(original, [text("assistant", "a1", "yo")]);
    expect(original).toHaveLength(1);
  });
});

describe("mergeHistory", () => {
  it("puts history first and keeps rows that only exist on screen", () => {
    const history = [text("user", "u1", "old"), text("assistant", "a1", "older")];
    const current = [text("assistant", "a1", "older"), text("assistant", "a2", "live")];
    expect(mergeHistory(history, current).map((row) => row.key)).toEqual(["u1", "a1", "a2"]);
  });

  it("replaces an optimistic user row with the saved message that has the same otid", () => {
    const optimistic = optimisticUserRow("hello", "o1");
    const saved = text("user", "user:uuid:server", "hello", "o1");
    expect(mergeHistory([saved], [optimistic])).toEqual([saved]);
  });

  it("carries attachments on the optimistic user row when provided", () => {
    const attachments = [
      { id: "att-1", name: "a.jpg", data: "abc", mediaType: "image/jpeg", width: 100, height: 80 },
    ];
    expect(optimisticUserRow("look", "o2", attachments)).toEqual({
      kind: "user",
      key: "user:otid:o2",
      text: "look",
      otid: "o2",
      attachments,
    });
  });
});

describe("mergeTail", () => {
  it("keeps older rows before the tail window and appends newly arrived tail rows at the end", () => {
    const current = [
      text("user", "u1", "old 1"),
      text("assistant", "a1", "old 2"),
      text("user", "u2", "recent 1"),
      text("assistant", "a2", "recent 2"),
    ];
    const tail = [
      text("user", "u2", "recent 1"),
      text("assistant", "a2", "recent 2"),
      text("user", "u3", "from cli"),
      text("assistant", "a3", "reply from cli"),
    ];
    expect(mergeTail(current, tail).map((row) => row.key)).toEqual([
      "u1",
      "a1",
      "u2",
      "a2",
      "u3",
      "a3",
    ]);
  });

  it("preserves trailing live-only rows and reconciles optimistic user messages by otid", () => {
    const optimistic = optimisticUserRow("typing", "o-live");
    const current = [
      text("user", "u1", "older"),
      text("assistant", "a1", "mid"),
      optimistic,
    ];
    const tail = [
      text("assistant", "a1", "mid updated"),
      text("assistant", "a2", "new external"),
    ];
    expect(mergeTail(current, tail)).toEqual([
      text("user", "u1", "older"),
      text("assistant", "a1", "mid updated"),
      text("assistant", "a2", "new external"),
      optimistic,
    ]);

    const confirmed = text("user", "user:uuid:srv", "typing", "o-live");
    expect(mergeTail(mergeTail(current, tail), [tail[1]!, confirmed])).toEqual([
      text("user", "u1", "older"),
      text("assistant", "a1", "mid updated"),
      text("assistant", "a2", "new external"),
      confirmed,
    ]);
  });

  it("keeps existing toolName and toolInput when a tail edge splits a tool call", () => {
    const fullTool: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t1",
      toolCallId: "t1",
      toolName: "Bash",
      toolInput: { command: "ls" },
      status: "ready",
    };
    const splitTailTool: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t1",
      toolCallId: "t1",
      toolName: "?",
      toolInput: {},
      status: "complete",
      result: { content: "ok", isError: false },
    };
    const merged = mergeTail([text("user", "u1", "old"), fullTool], [splitTailTool, text("assistant", "a1", "done")]);
    expect(merged[1]).toEqual({
      ...splitTailTool,
      toolName: "Bash",
      toolInput: { command: "ls" },
    });
  });

  it("appends a disjoint tail after existing rows", () => {
    const current = [text("user", "u1", "old")];
    const tail = [text("user", "u50", "way newer"), text("assistant", "a50", "reply")];
    expect(mergeTail(current, tail).map((row) => row.key)).toEqual(["u1", "u50", "a50"]);
  });
});

describe("general settings gating", () => {
  it("hides reasoning rows without breaking surrounding tool-call order or mutating source rows", () => {
    const rows: ChatRow[] = [
      text("user", "u1", "Run the tests"),
      text("reasoning", "r1", "First thought"),
      tool("t1", "complete"),
      text("reasoning", "r2", "Second thought"),
      tool("t2", "complete"),
      text("assistant", "a1", "All green."),
    ];

    expect(visibleTranscriptRows(rows, true)).toEqual(rows);
    const hidden = visibleTranscriptRows(rows, false);
    expect(hidden.map((row) => row.key)).toEqual([
      "u1",
      "tool_call:id:t1",
      "tool_call:id:t2",
      "a1",
    ]);
    // Original list stays intact so toggling reasoning back on restores everything.
    expect(rows).toHaveLength(6);
  });

  it("hides only resolved and permitted tool executions", () => {
    const completedPermitted: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-ok",
      toolCallId: "t-ok",
      toolName: "Read",
      toolInput: { file_path: "a.ts" },
      status: "complete",
      result: { content: "ok", isError: false },
    };
    expect(isResolvedAndPermittedToolCall(completedPermitted)).toBe(true);

    const rows: ChatRow[] = [
      text("user", "u1", "Read a.ts"),
      completedPermitted,
      text("assistant", "a1", "Done."),
    ];
    expect(
      visibleTranscriptRows(rows, {
        showReasoning: true,
        showToolExecutions: false,
      }).map((row) => row.key),
    ).toEqual(["u1", "a1"]);
  });

  it("never hides a pending approval request in any state when tool executions are off", () => {
    const streamingCall: ChatRow = { ...tool("t-stream", "streaming") };
    const readyCall: ChatRow = { ...tool("t-ready", "ready") };
    const completePendingCall: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-pending-complete",
      toolCallId: "t-pending-complete",
      toolName: "Bash",
      toolInput: { command: "rm -rf /tmp/x" },
      status: "complete",
      result: { content: "ok", isError: false },
    };
    const completedPermitted: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-ok",
      toolCallId: "t-ok",
      toolName: "Read",
      toolInput: { file_path: "a.ts" },
      status: "complete",
      result: { content: "ok", isError: false },
    };

    const filtered = visibleTranscriptRows(
      [streamingCall, readyCall, completePendingCall, completedPermitted],
      {
        showReasoning: true,
        showToolExecutions: false,
        pendingApprovalToolCallIds: new Set(["t-ready", "t-pending-complete"]),
      },
    );

    expect(filtered.map((row) => row.key)).toEqual([
      "tool_call:id:t-stream",
      "tool_call:id:t-ready",
      "tool_call:id:t-pending-complete",
    ]);
  });

  it("never hides a tool call that failed or was denied when tool executions are off", () => {
    const failedTool: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-err",
      toolCallId: "t-err",
      toolName: "Bash",
      toolInput: { command: "false" },
      status: "complete",
      result: { content: "exit 1", isError: true },
    };
    const deniedTool: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-denied",
      toolCallId: "t-denied",
      toolName: "Bash",
      toolInput: { command: "sudo rm" },
      status: "complete",
      result: { content: "Denied", isError: true },
    };
    const completedPermitted: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-ok",
      toolCallId: "t-ok",
      toolName: "Read",
      toolInput: { file_path: "a.ts" },
      status: "complete",
      result: { content: "ok", isError: false },
    };

    const filtered = visibleTranscriptRows([completedPermitted, failedTool, deniedTool], {
      showReasoning: true,
      showToolExecutions: false,
    });
    expect(filtered.map((row) => row.key)).toEqual([
      "tool_call:id:t-err",
      "tool_call:id:t-denied",
    ]);
  });

  it("never hides the assistant's own messages or conversation effects when tool executions are off", () => {
    const completedPermitted: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-ok",
      toolCallId: "t-ok",
      toolName: "Read",
      toolInput: { file_path: "package.json" },
      status: "complete",
      result: { content: '{"version":"0.3.0"}', isError: false },
    };
    const unresolvedNoResult: ChatRow = {
      ...tool("t-no-res", "complete"),
    };

    const filtered = visibleTranscriptRows(
      [
        text("user", "u1", "What version is it?"),
        completedPermitted,
        unresolvedNoResult,
        text("assistant", "a1", "The version in package.json is 0.3.0."),
      ],
      {
        showReasoning: true,
        showToolExecutions: false,
      },
    );

    expect(filtered.map((row) => row.key)).toEqual([
      "u1",
      "tool_call:id:t-no-res",
      "a1",
    ]);
  });

  it("gates the composer ContextGauge by flag and token availability", () => {
    expect(shouldShowContextGauge(true, 12_000)).toBe(true);
    expect(shouldShowContextGauge(true, 0)).toBe(true);
    expect(shouldShowContextGauge(false, 12_000)).toBe(false);
    expect(shouldShowContextGauge(true, null)).toBe(false);
    expect(shouldShowContextGauge(false, null)).toBe(false);
  });
});

describe("agent block avatar grouping", () => {
  it("renders one avatar at the start of each contiguous agent block", () => {
    const rows: ChatRow[] = [
      text("user", "u1", "Hello"),
      text("assistant", "a1", "Plain reply"),
      text("user", "u2", "Run check"),
      text("reasoning", "r1", "Thinking"),
      tool("t1", "complete"),
      text("assistant", "a2", "All green"),
    ];

    expect(rows.map((_, i) => isAgentBlockStart(rows, i))).toEqual([
      false, // u1
      true,  // a1 (block 1 start)
      false, // u2
      true,  // r1 (block 2 start)
      false, // t1 (same block)
      false, // a2 (same block)
    ]);
  });

  it("keeps the avatar when the first row(s) of a block are hidden by reasoning/tool flags", () => {
    const completedPermitted: ChatRow = {
      kind: "tool_call",
      key: "tool_call:id:t-ok",
      toolCallId: "t-ok",
      toolName: "Read",
      toolInput: { file_path: "a.ts" },
      status: "complete",
      result: { content: "ok", isError: false },
    };

    const rows: ChatRow[] = [
      text("reasoning", "r0", "Leading hidden reasoning"),
      completedPermitted,
      text("assistant", "a0", "First visible reply"),
      text("user", "u1", "Next question"),
      text("reasoning", "r1", "Hidden thought"),
      completedPermitted,
      text("assistant", "a1", "Second visible reply"),
    ];

    const visible = visibleTranscriptRows(rows, {
      showReasoning: false,
      showToolExecutions: false,
    });

    expect(visible.map((row) => row.key)).toEqual(["a0", "u1", "a1"]);
    expect(visible.map((_, i) => isAgentBlockStart(visible, i))).toEqual([
      true,  // a0 at index 0 survives hidden r0 + t-ok
      false, // u1
      true,  // a1 after u1 survives hidden r1 + t-ok
    ]);
  });
});
