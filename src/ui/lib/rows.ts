import type { ChatAttachment, ChatRow, ChatTextRow, ChatToolRow } from "../types";

/**
 * Identity used to reconcile a row across the live stream, restored history,
 * and the optimistic user row drawn before Letta has seen the message.
 * Keep in sync with `rowIdentity` in src/electron/libs/transcript.ts.
 */
export function rowIdentity(row: ChatRow): string {
  return row.kind !== "tool_call" && row.otid ? `${row.kind}:otid:${row.otid}` : row.key;
}

/**
 * Keep thumbnails already displayed on an optimistic/existing user row if an
 * incoming stream or history update for the same identity arrives without
 * extracted attachments.
 */
function preserveUserAttachments(incoming: ChatRow, previous: ChatRow | undefined): ChatRow {
  if (
    incoming.kind !== "user" ||
    (incoming.attachments && incoming.attachments.length > 0) ||
    !previous ||
    previous.kind !== "user" ||
    !previous.attachments?.length
  ) {
    return incoming;
  }
  const rest = { ...incoming };
  delete rest.missingAttachmentCount;
  return { ...rest, attachments: previous.attachments };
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
      next[position] = preserveUserAttachments(row, next[position]);
    }
  }
  return next;
}

/** History rows first, then rows that only exist on screen (the live turn). */
export function mergeHistory(history: ChatRow[], current: ChatRow[]): ChatRow[] {
  const currentById = new Map(current.map((row) => [rowIdentity(row), row]));
  const mergedHistory = history.map((row) =>
    preserveUserAttachments(row, currentById.get(rowIdentity(row))),
  );
  const seen = new Set(mergedHistory.map(rowIdentity));
  return [...mergedHistory, ...current.filter((row) => !seen.has(rowIdentity(row)))];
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
  // Likewise keep user thumbnails already on screen if the incoming row lacks them.
  const currentById = new Map(current.map((row) => [rowIdentity(row), row]));
  const mergedTail = tail.map((row) => {
    const prev = currentById.get(rowIdentity(row));
    if (row.kind === "tool_call" && row.toolName === "?") {
      if (!prev || prev.kind !== "tool_call" || prev.toolName === "?") return row;
      return { ...row, toolName: prev.toolName, toolInput: prev.toolInput };
    }
    return preserveUserAttachments(row, prev);
  });

  // Walk the overlap window in the current order and take the tail's version of
  // each row where it has one. Rows the tail does not know about are screen-only
  // — the optimistic user message while it is still in flight — and must stay
  // exactly where they are. Replacing the window wholesale made the message the
  // user just sent disappear until the server echoed it back.
  const tailByIdentity = new Map(mergedTail.map((row) => [rowIdentity(row), row]));
  const window = current.slice(firstOverlap, lastOverlap + 1).map((row) => {
    const identity = rowIdentity(row);
    return tailByIdentity.get(identity) ?? row;
  });

  const windowIdentities = new Set(window.map((row) => rowIdentity(row)));
  const tailOnly = mergedTail.filter((row) => !windowIdentities.has(rowIdentity(row)));

  return [...current.slice(0, firstOverlap), ...window, ...tailOnly, ...current.slice(lastOverlap + 1)];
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

/** Minimum gap between consecutive visible rows before showing a new timestamp. */
export const TIMESTAMP_GAP_MS = 5 * 60_000;

function parseRowTimeMs(row: ChatRow | undefined): number | null {
  if (!row || row.kind === "tool_call" || !row.date) return null;
  const parsed = Date.parse(row.date);
  return Number.isNaN(parsed) ? null : parsed;
}

function isTimestampEligibleMessage(row: ChatRow | undefined): boolean {
  if (!row || (row.kind !== "user" && row.kind !== "assistant")) return false;
  if (row.text.trim().length > 0) return true;
  if (row.kind === "user") {
    return (row.attachments?.length ?? 0) > 0 || (row.missingAttachmentCount ?? 0) > 0;
  }
  return false;
}

/**
 * Decide whether `visibleRows[index]` should display a timestamp under its
 * bubble. Evaluated over already-filtered `visibleRows` so rows hidden by
 * `showReasoning` / `showToolExecutions` never suppress visible timestamps.
 *
 * Rules, in order:
 * 1. Only user/assistant messages with content and a valid `date` qualify.
 * 2. Always show on the first message of the conversation.
 * 3. Show when more than 5 minutes separate it from the previous visible row.
 * 4. Show on the last message of the transcript.
 * 5. Otherwise omit.
 */
export function shouldShowRowTimestamp(visibleRows: readonly ChatRow[], index: number): boolean {
  const row = visibleRows[index];
  if (!isTimestampEligibleMessage(row)) return false;
  const currentMs = parseRowTimeMs(row);
  if (currentMs === null) return false;

  // Rule 1: first message of the conversation.
  let hasEarlierMessage = false;
  for (let i = index - 1; i >= 0; i--) {
    if (isTimestampEligibleMessage(visibleRows[i])) {
      hasEarlierMessage = true;
      break;
    }
  }
  if (!hasEarlierMessage) return true;

  // Rule 2: > 5 minutes since the previous visible dated row.
  let prevMs: number | null = null;
  for (let i = index - 1; i >= 0; i--) {
    const candidateMs = parseRowTimeMs(visibleRows[i]);
    if (candidateMs !== null) {
      prevMs = candidateMs;
      break;
    }
  }
  if (prevMs !== null && Math.abs(currentMs - prevMs) > TIMESTAMP_GAP_MS) {
    return true;
  }

  // Rule 3: last message of the transcript.
  for (let i = index + 1; i < visibleRows.length; i++) {
    if (isTimestampEligibleMessage(visibleRows[i])) {
      return false;
    }
  }
  return true;
}

/** Whether the composer's ContextGauge should render for the current turn. */
export function shouldShowContextGauge(
  showContextGauge: boolean,
  contextTokens: number | null,
): boolean {
  return showContextGauge && contextTokens !== null;
}

export const CONTEXT_WINDOW_UNKNOWN_TITLE = "Context window unknown for this model.";

export type ContextGaugeMetrics = {
  ratio: number | null;
  percent: number | null;
  barWidthPercent: number;
};

/**
 * Derive ring fill ratio, label percentage, and popover bar width from a
 * single clamped ratio so the ring, percentage label, and bar never disagree.
 */
export function contextGaugeMetrics(
  tokens: number,
  limit: number | null,
): ContextGaugeMetrics {
  if (limit === null || !Number.isFinite(limit) || limit <= 0) {
    return { ratio: null, percent: null, barWidthPercent: 0 };
  }
  const safeTokens = Number.isFinite(tokens) ? tokens : 0;
  const ratio = Math.min(Math.max(safeTokens / limit, 0), 1);
  return {
    ratio,
    percent: Math.round(ratio * 100),
    barWidthPercent: ratio * 100,
  };
}
