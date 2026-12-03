import {
  createTranscriptAccumulator,
  type LettaConversationMessage,
  type TranscriptRow,
} from "@letta-ai/letta-agent-sdk";
import type { ChatAttachment, ChatRow } from "../types.js";

/**
 * Projection from the SDK's transcript rows to what the renderer draws.
 *
 * The SDK's transcript accumulator owns reconciliation (joining streamed
 * fragments, pairing tool calls with results, replaying history). This file
 * only narrows its rows and handles the details the accumulator leaves to the
 * application.
 */

const MAX_TOOL_OUTPUT_CHARS = 20_000;
const HEARTBEAT_OK_TOKEN = "HEARTBEAT_OK";

/**
 * Letta injects environment context into user messages as `<system-reminder>`
 * blocks, and background harness completions as `<task-notification>` blocks
 * (often followed by a `Full transcript available at: ...` line). They are
 * prompt/harness plumbing, not something the user typed.
 *
 * `<skill_content>` blocks are the harness loading a skill body into the turn.
 * They are instructions for the agent, never a message the user wrote.
 */
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>\s*/g;
const TASK_NOTIFICATION =
  /<task-notification>[\s\S]*?<\/task-notification>(?:[ \t]*\r?\n[ \t]*Full transcript available at:[^\r\n]*)?\s*/g;
const SKILL_CONTENT = /<skill_content\b[^>]*>[\s\S]*?<\/skill_content>\s*/g;
const ATTACHED_IMAGE_PATTERN =
  "<attached[-_]image(?:\\s+(?:\"[^\"]*\"|'[^']*'|[^>\"'])*)?(?:\\s*\\/>|\\s*>(?:\\s*<\\/attached[-_]image\\s*>)?)";
const ATTACHED_IMAGE_LINE = new RegExp(
  `^[ \\t]*(?:${ATTACHED_IMAGE_PATTERN}[ \\t]*)+(?:\\r?\\n|$)`,
  "gim",
);
const ATTACHED_IMAGE_INLINE = new RegExp(`[ \\t]*${ATTACHED_IMAGE_PATTERN}[ \\t]*`, "gi");
const ATTACHED_IMAGE_COUNT = new RegExp(ATTACHED_IMAGE_PATTERN, "gi");

function cleanUserText(raw: string): string {
  return raw
    .replace(SYSTEM_REMINDER, "")
    .replace(TASK_NOTIFICATION, "")
    .replace(SKILL_CONTENT, "")
    .replace(ATTACHED_IMAGE_LINE, "")
    .replace(ATTACHED_IMAGE_INLINE, (match, offset: number, source: string) => {
      const before = offset > 0 ? source[offset - 1] : "\n";
      const after = offset + match.length < source.length ? source[offset + match.length] : "\n";
      return before !== "\n" && before !== "\r" && after !== "\n" && after !== "\r" ? " " : "";
    })
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function countAttachmentMarkers(raw: string): number {
  return raw.match(ATTACHED_IMAGE_COUNT)?.length ?? 0;
}

function extensionForMediaType(mediaType: string): string {
  switch (mediaType.toLowerCase()) {
    case "image/png":
      return "png";
    case "image/webp":
      return "webp";
    case "image/gif":
      return "gif";
    default:
      return "jpg";
  }
}

function imageDimensionsFromBase64(data: string): { width: number; height: number } | undefined {
  try {
    const bytes = Buffer.from(data, "base64");
    if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      const width = bytes.readUInt32BE(16);
      const height = bytes.readUInt32BE(20);
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    if (bytes.length >= 10 && bytes.toString("ascii", 0, 4) === "GIF8") {
      const width = bytes.readUInt16LE(6);
      const height = bytes.readUInt16LE(8);
      return width > 0 && height > 0 ? { width, height } : undefined;
    }
    if (bytes.length >= 30 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
      const chunk = bytes.toString("ascii", 12, 16);
      if (chunk === "VP8 " && bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
        const width = bytes.readUInt16LE(26) & 0x3fff;
        const height = bytes.readUInt16LE(28) & 0x3fff;
        return width > 0 && height > 0 ? { width, height } : undefined;
      }
      if (chunk === "VP8L" && bytes[20] === 0x2f) {
        const bits = bytes.readUInt32LE(21);
        const width = (bits & 0x3fff) + 1;
        const height = ((bits >> 14) & 0x3fff) + 1;
        return width > 0 && height > 0 ? { width, height } : undefined;
      }
      if (chunk === "VP8X") {
        const width = bytes.readUIntLE(24, 3) + 1;
        const height = bytes.readUIntLE(27, 3) + 1;
        return width > 0 && height > 0 ? { width, height } : undefined;
      }
    }
    if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
      let offset = 2;
      while (offset + 3 < bytes.length) {
        if (bytes[offset] !== 0xff) {
          offset += 1;
          continue;
        }
        while (offset + 1 < bytes.length && bytes[offset + 1] === 0xff) {
          offset += 1;
        }
        if (offset + 1 >= bytes.length) break;
        const marker = bytes[offset + 1]!;
        if (marker === 0xd9 || marker === 0xda) break;
        const isSof =
          marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof) {
          if (offset + 8 >= bytes.length) break;
          const height = bytes.readUInt16BE(offset + 5);
          const width = bytes.readUInt16BE(offset + 7);
          return width > 0 && height > 0 ? { width, height } : undefined;
        }
        if ((marker >= 0xd0 && marker <= 0xd9) || marker === 0x01 || marker === 0x00) {
          offset += 2;
          continue;
        }
        const segLen = bytes.readUInt16BE(offset + 2);
        if (segLen < 2) break;
        offset += 2 + segLen;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function mediaTypeFromBase64(data: string): string {
  try {
    const bytes = Buffer.from(data.slice(0, 32), "base64");
    if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return "image/png";
    }
    if (bytes.length >= 4 && bytes.toString("ascii", 0, 4) === "GIF8") {
      return "image/gif";
    }
    if (bytes.length >= 12 && bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
      return "image/webp";
    }
  } catch {
    // Fall back to JPEG below.
  }
  return "image/jpeg";
}

function countImageParts(content: unknown): number {
  if (!Array.isArray(content)) return 0;
  let count = 0;
  for (const item of content) {
    const part = asRecord(item);
    if (part?.type === "image") count += 1;
  }
  return count;
}

function extractAttachmentsFromContent(content: unknown, keyPrefix: string): ChatAttachment[] {
  if (!Array.isArray(content)) return [];
  const attachments: ChatAttachment[] = [];
  for (const item of content) {
    const part = asRecord(item);
    if (!part || part.type !== "image") continue;
    const source = asRecord(part.source);
    if (!source) continue;
    let mediaType: string | undefined;
    let data: string | undefined;
    const explicitMediaType =
      typeof source.media_type === "string" && source.media_type
        ? source.media_type
        : typeof source.mediaType === "string" && source.mediaType
          ? source.mediaType
          : undefined;
    if (
      (source.type === "base64" || source.type === "letta" || source.type === undefined) &&
      typeof source.data === "string" &&
      source.data.trim().length > 0
    ) {
      const rawData = source.data.trim();
      const dataUrlMatch = /^data:([^;,]+);base64,(.+)$/i.exec(rawData);
      if (dataUrlMatch) {
        mediaType = explicitMediaType ?? dataUrlMatch[1];
        data = dataUrlMatch[2];
      } else {
        data = rawData;
        mediaType = explicitMediaType ?? mediaTypeFromBase64(rawData);
      }
    } else if (source.type === "url" && typeof source.url === "string") {
      const match = /^data:([^;,]+);base64,(.+)$/i.exec(source.url);
      if (match) {
        mediaType = match[1];
        data = match[2];
      }
    }
    if (!mediaType || !data) continue;
    const dims = imageDimensionsFromBase64(data);
    attachments.push({
      id: `${keyPrefix}-att-${attachments.length}`,
      name: `image-${attachments.length + 1}.${extensionForMediaType(mediaType)}`,
      data,
      mediaType,
      ...(dims ? { width: dims.width, height: dims.height } : {}),
    });
  }
  return attachments;
}

function clip(text: string): string {
  if (text.length <= MAX_TOOL_OUTPUT_CHARS) return text;
  const hidden = text.length - MAX_TOOL_OUTPUT_CHARS;
  return `${text.slice(0, MAX_TOOL_OUTPUT_CHARS)}\n... ${hidden.toLocaleString()} more characters`;
}

export function toChatRow(row: TranscriptRow & { date?: string }, date?: string): ChatRow {
  if (row.kind === "tool_call") {
    return {
      kind: "tool_call",
      key: row.key,
      toolCallId: row.toolCallId,
      toolName: row.toolName,
      toolInput: row.toolInput,
      status: row.status,
      ...(row.result
        ? { result: { content: clip(row.result.content), isError: row.result.isError } }
        : {}),
    };
  }
  const resolvedDate =
    typeof date === "string" && date
      ? date
      : typeof row.date === "string" && row.date
        ? row.date
        : undefined;
  return {
    kind: row.kind,
    key: row.key,
    text: row.kind === "user" ? cleanUserText(row.text) : row.text,
    ...(row.otid ? { otid: row.otid } : {}),
    ...(resolvedDate ? { date: resolvedDate } : {}),
  };
}

/**
 * Identity used to reconcile a row across the live stream, restored history,
 * and the optimistic user row the renderer draws before Letta has seen it.
 * Keep in sync with `rowIdentity` in src/ui/lib/rows.ts.
 */
export function rowIdentity(row: ChatRow): string {
  return row.kind !== "tool_call" && row.otid ? `${row.kind}:otid:${row.otid}` : row.key;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : undefined;
}

/**
 * Tool calls the user refused. A refusal is recorded as an
 * `approval_response_message`, which is not transcript content, so without
 * this a denied call would restore as one still waiting for its result.
 */
function deniedToolCallIds(messages: readonly LettaConversationMessage[]): Set<string> {
  const denied = new Set<string>();
  for (const message of messages) {
    const source = asRecord(message);
    if (source?.message_type !== "approval_response_message") continue;

    const approvals = Array.isArray(source.approvals) ? source.approvals : [source];
    for (const entry of approvals) {
      const approval = asRecord(entry);
      const toolCallId = approval?.tool_call_id;
      if (typeof toolCallId !== "string") continue;
      if (approval?.approve === false || approval?.status === "error") denied.add(toolCallId);
    }
  }
  return denied;
}

function hasTextPart(content: unknown): boolean {
  if (typeof content === "string") return content.length > 0;
  if (Array.isArray(content)) {
    return content.some((part) => {
      if (typeof part === "string") return part.length > 0;
      const record = asRecord(part);
      return typeof record?.text === "string" && record.text.length > 0;
    });
  }
  return typeof asRecord(content)?.text === "string";
}

/** Project a persisted history page (newest first) into renderer rows. */
export function projectHistory(messages: readonly LettaConversationMessage[]): ChatRow[] {
  const userAttachments = new Map<string, ChatAttachment[]>();
  const userImagePartCounts = new Map<string, number>();
  const rowDates = new Map<string, string>();
  const normalizedMessages: LettaConversationMessage[] = [];

  for (const message of [...messages].reverse()) {
    const record = asRecord(message);
    if (record) {
      const textKind =
        record.message_type === "user_message"
          ? "user"
          : record.message_type === "assistant_message"
            ? "assistant"
            : record.message_type === "reasoning_message"
              ? "reasoning"
              : undefined;
      if (textKind) {
        const msgDate =
          typeof record.date === "string" && record.date.trim().length > 0
            ? record.date
            : undefined;
        if (msgDate) {
          const otid = typeof record.otid === "string" && record.otid ? record.otid : undefined;
          const id = typeof record.id === "string" && record.id ? record.id : undefined;
          if (otid && !rowDates.has(`${textKind}:otid:${otid}`)) {
            rowDates.set(`${textKind}:otid:${otid}`, msgDate);
          }
          if (id && !rowDates.has(`${textKind}:uuid:${id}`)) {
            rowDates.set(`${textKind}:uuid:${id}`, msgDate);
          }
        }
      }
    }

    if (record?.message_type !== "user_message") {
      normalizedMessages.push(message);
      continue;
    }
    // Clients such as chat.letta.com and Hearthside persist plain string
    // content while Alice Desktop persists content part arrays. Normalize
    // strings to a single text part before rebasing so both shapes take the
    // exact same path.
    let content: unknown =
      typeof record.content === "string"
        ? [{ type: "text", text: record.content }]
        : record.content;

    const otid = typeof record.otid === "string" && record.otid ? record.otid : undefined;
    const id = typeof record.id === "string" && record.id ? record.id : undefined;
    const identity = otid ? `user:otid:${otid}` : id ? `user:uuid:${id}` : undefined;
    if (identity && Array.isArray(content)) {
      const imagePartCount = countImageParts(content);
      if (imagePartCount > 0) {
        userImagePartCounts.set(identity, imagePartCount);
      }
      const attachments = extractAttachmentsFromContent(content, identity);
      if (attachments.length > 0) {
        userAttachments.set(identity, attachments);
      }
      if (imagePartCount > 0 && !hasTextPart(content)) {
        content = [...content, { type: "text", text: " " }];
      }
    }
    if (content !== record.content) {
      normalizedMessages.push({
        ...record,
        content,
      } as unknown as LettaConversationMessage);
    } else {
      normalizedMessages.push(message);
    }
  }
  normalizedMessages.reverse();

  const rows = createTranscriptAccumulator().rebase(normalizedMessages, { order: "desc" });
  const denied = deniedToolCallIds(messages);

  const projected: ChatRow[] = [];
  for (const source of rows) {
    const row = toChatRow(source);
    if (row.kind === "tool_call") {
      projected.push(
        !row.result && denied.has(row.toolCallId)
          ? { ...row, status: "complete", result: { content: "Denied", isError: true } }
          : row,
      );
      continue;
    }

    const identity = rowIdentity(row);
    const date = rowDates.get(identity) ?? rowDates.get(row.key);
    const attachments = row.kind === "user" ? userAttachments.get(identity) : undefined;
    const imagePartCount = row.kind === "user" ? (userImagePartCounts.get(identity) ?? 0) : 0;
    const unextractedImageCount = Math.max(0, imagePartCount - (attachments?.length ?? 0));
    const markerMissingCount =
      source.kind === "user" && !attachments?.length ? countAttachmentMarkers(source.text) : 0;
    const missingAttachmentCount = Math.max(unextractedImageCount, markerMissingCount);

    if (
      row.text ||
      (row.kind === "user" && ((attachments?.length ?? 0) > 0 || missingAttachmentCount > 0))
    ) {
      const hasAttachments =
        (attachments?.length ?? 0) > 0 ||
        ("attachments" in source &&
          Array.isArray((source as { attachments?: unknown[] }).attachments) &&
          (source as { attachments: unknown[] }).attachments.length > 0);
      if (row.kind === "assistant" && !hasAttachments && row.text.trim() === HEARTBEAT_OK_TOKEN) {
        continue;
      }
      projected.push({
        ...row,
        ...(date ? { date } : {}),
        ...(attachments?.length ? { attachments } : {}),
        ...(missingAttachmentCount > 0 ? { missingAttachmentCount } : {}),
      });
    }
  }
  return projected;
}

/** History rows first, then rows that only exist in the live stream. */
export function mergeHistory(history: ChatRow[], live: ChatRow[]): ChatRow[] {
  const seen = new Set(history.map(rowIdentity));
  return [...history, ...live.filter((row) => !seen.has(rowIdentity(row)))];
}

/**
 * Runtime errors arrive as JSON nested inside JSON strings. Dig out the
 * innermost human-readable message.
 */
export function describeError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? "");
  let best = raw;

  const visit = (value: unknown, depth: number): void => {
    if (depth > 8) return;
    if (typeof value === "string") {
      const trimmed = value.trim();
      const start = trimmed.search(/[{[]/);
      if (start >= 0) {
        try {
          visit(JSON.parse(trimmed.slice(start)), depth + 1);
          return;
        } catch {
          // Not JSON after all - treat it as the message.
        }
      }
      if (trimmed) best = trimmed;
      return;
    }
    const record = asRecord(value);
    if (!record) return;
    for (const key of ["error", "detail", "message"]) {
      if (record[key] !== undefined) {
        visit(record[key], depth + 1);
        return;
      }
    }
  };

  visit(raw, 0);
  return best || "Something went wrong.";
}

export type TurnUsage = {
  contextTokens: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
};

function parseTokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function usageFromRecord(source: Record<string, unknown>): TurnUsage | undefined {
  if (
    !("context_tokens" in source) &&
    !("prompt_tokens" in source) &&
    !("completion_tokens" in source)
  ) {
    return undefined;
  }
  return {
    contextTokens: parseTokenCount(source.context_tokens),
    promptTokens: parseTokenCount(source.prompt_tokens),
    completionTokens: parseTokenCount(source.completion_tokens),
  };
}

/**
 * Extract token usage from an SDK stream message: either a `result` carrying
 * `usage` or a `stream_event` wrapping `usage_statistics`.
 */
export function extractUsageStats(message: unknown): TurnUsage | undefined {
  const record = asRecord(message);
  if (!record) return undefined;
  if (record.type === "result") {
    const usage = asRecord(record.usage);
    return usage ? usageFromRecord(usage) : undefined;
  }
  if (record.type === "stream_event") {
    const event = asRecord(record.event);
    if (event?.message_type !== "usage_statistics") return undefined;
    return usageFromRecord(event);
  }
  return undefined;
}
