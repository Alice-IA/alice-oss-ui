import { describe, expect, it } from "vitest";
import {
  mergeHistory,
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

  it("gates the composer ContextGauge by flag and token availability", () => {
    expect(shouldShowContextGauge(true, 12_000)).toBe(true);
    expect(shouldShowContextGauge(true, 0)).toBe(true);
    expect(shouldShowContextGauge(false, 12_000)).toBe(false);
    expect(shouldShowContextGauge(true, null)).toBe(false);
    expect(shouldShowContextGauge(false, null)).toBe(false);
  });
});
