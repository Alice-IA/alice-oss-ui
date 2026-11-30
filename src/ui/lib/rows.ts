import type { ChatAttachment, ChatRow, ChatTextRow, ChatToolRow } from "../types";

/**
 * Identity used to reconcile a row across the live stream, restored history,
 * and the optimistic user row drawn before Letta has seen the message.
 * Keep in sync with `rowIdentity` in src/electron/libs/transcript.ts.
 */
export function rowIdentity(row: ChatRow): string {
  return row.kind !== "tool_call" && row.otid ? `${row.kind}:otid:${row.otid}` : row.key;
}

/** Replace rows that already exist and append the rest, keeping first-seen order. */
export function upsertRows(rows: ChatRow[], incoming: ChatRow[]): ChatRow[] {
  const next = [...rows];
  const index = new Map(next.map((row, position) => [rowIdentity(row), position]));
  for (const row of incoming) {
    const identity = rowIdentity(row);
    const position = index.get(identity);
    if (position === undefined) {
      index.set(identity, next.length);
      next.push(row);
    } else {
      next[position] = row;
    }
  }
  return next;
}

/** History rows first, then rows that only exist on screen (the live turn). */
export function mergeHistory(history: ChatRow[], current: ChatRow[]): ChatRow[] {
  const seen = new Set(history.map(rowIdentity));
  return [...history, ...current.filter((row) => !seen.has(rowIdentity(row)))];
}

/**
 * Merge a freshly fetched tail page into existing screen rows without pulling
 * the tail ahead of older rows that sit outside the tail window.
 */
export function mergeTail(current: ChatRow[], tail: ChatRow[]): ChatRow[] {
  if (tail.length === 0) return current;
  if (current.length === 0) return tail;

  const tailById = new Map(tail.map((row) => [rowIdentity(row), row]));
  const firstOverlap = current.findIndex((row) => tailById.has(rowIdentity(row)));
  if (firstOverlap === -1) return [...current, ...tail];

  let lastOverlap = firstOverlap;
  for (let i = current.length - 1; i > firstOverlap; i--) {
    if (tailById.has(rowIdentity(current[i]))) {
      lastOverlap = i;
      break;
    }
  }

  // If the tail's oldest edge split a tool call (tool_return in tail without its
  // earlier request), keep the existing tool name and input from screen state.
  const currentById = new Map(current.map((row) => [rowIdentity(row), row]));
  const mergedTail = tail.map((row) => {
    if (row.kind !== "tool_call" || row.toolName !== "?") return row;
    const prev = currentById.get(rowIdentity(row));
    if (!prev || prev.kind !== "tool_call" || prev.toolName === "?") return row;
    return { ...row, toolName: prev.toolName, toolInput: prev.toolInput };
  });

  return [...current.slice(0, firstOverlap), ...mergedTail, ...current.slice(lastOverlap + 1)];
}

/** The row drawn for a message the moment the user sends it. */
export function optimisticUserRow(
  text: string,
  otid: string,
  attachments?: ChatAttachment[],
): ChatTextRow {
  return {
    kind: "user",
    key: `user:otid:${otid}`,
    text,
    otid,
    ...(attachments && attachments.length > 0 ? { attachments } : {}),
  };
}

export type TranscriptVisibilityOptions = {
  showReasoning: boolean;
  showToolExecutions: boolean;
  /** Tool call IDs currently awaiting user approval must remain visible even if tool rows are hidden. */
  pendingApprovalToolCallIds?: ReadonlySet<string>;
};

/**
 * True only when a tool call is both resolved (completed with a non-error result)
 * and permitted (not awaiting user approval). Anything unresolved or problematic
 * stays visible regardless of the `showToolExecutions` toggle.
 */
export function isResolvedAndPermittedToolCall(
  row: ChatToolRow,
  pendingApprovalToolCallIds?: ReadonlySet<string>,
): boolean {
  if (pendingApprovalToolCallIds?.has(row.toolCallId)) return false;
  if (row.status !== "complete") return false;
  if (!row.result || row.result.isError) return false;
  return true;
}

/**
 * Filter transcript rows for display without mutating stored rows.
 * When `showToolExecutions` is false, hides only tool calls that are resolved
 * and permitted; pending approvals, unresolved calls, failed/denied calls, and
 * assistant/user messages stay visible.
 */
export function visibleTranscriptRows(
  rows: ChatRow[],
  options: TranscriptVisibilityOptions | boolean,
): ChatRow[] {
  const opts: TranscriptVisibilityOptions =
    typeof options === "boolean"
      ? { showReasoning: options, showToolExecutions: true }
      : options;

  return rows.filter((row) => {
    if (row.kind === "reasoning" && !opts.showReasoning) return false;
    if (
      row.kind === "tool_call" &&
      !opts.showToolExecutions &&
      isResolvedAndPermittedToolCall(row, opts.pendingApprovalToolCallIds)
    ) {
      return false;
    }
    return true;
  });
}

/** Whether a transcript row belongs to the agent side (assistant, reasoning, tool call). */
export function isAgentRow(row: ChatRow): boolean {
  return row.kind !== "user";
}

/**
 * True when `visibleRows[index]` is the first visible row of a contiguous
 * agent-side block, so the agent avatar renders once at the top of the block
 * and survives if earlier rows in the block were hidden by visibility flags.
 */
export function isAgentBlockStart(visibleRows: readonly ChatRow[], index: number): boolean {
  const row = visibleRows[index];
  if (!row || !isAgentRow(row)) return false;
  if (index === 0) return true;
  const prev = visibleRows[index - 1];
  return !prev || !isAgentRow(prev);
}

/** Whether the composer's ContextGauge should render for the current turn. */
export function shouldShowContextGauge(
  showContextGauge: boolean,
  contextTokens: number | null,
): boolean {
  return showContextGauge && contextTokens !== null;
}
