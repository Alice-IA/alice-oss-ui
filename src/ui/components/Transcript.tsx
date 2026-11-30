import { memo, useState } from "react";
import { relativeToFolder, toolLabel, toolSummary } from "../lib/format";
import MDContent from "../render/markdown";
import { useAppStore } from "../store";
import type { ChatRow, ChatTextRow, ChatToolRow } from "../types";
import { AgentAvatar, UserAvatar } from "./AgentAvatar";
import { CheckIcon, ChevronRightIcon, CloseIcon, Spinner } from "./icons";

const UserMessage = ({ row }: { row: ChatTextRow }) => {
  const attachments = row.attachments ?? [];
  const missingCount = row.missingAttachmentCount ?? 0;

  return (
    <div className="flex min-w-0 items-start justify-end gap-3">
      <div className="min-w-0 max-w-[calc(85%-3.5rem)] rounded-2xl bg-surface-tertiary px-4 py-2.5 text-ink-900">
        {row.text && <div className="whitespace-pre-wrap break-words">{row.text}</div>}
        {attachments.length > 0 && (
          <div className={`${row.text ? "mt-2 " : ""}flex max-w-[408px] flex-wrap gap-2`}>
            {attachments.map((attachment, index) => (
              <div
                key={`${row.key}-${attachment.id || index}-${index}`}
                className="flex flex-col items-start gap-1"
              >
                <button
                  type="button"
                  onClick={() =>
                    void window.bridge
                      ?.openImageAttachment?.({
                        data: attachment.data,
                        mediaType: attachment.mediaType,
                        name: attachment.name,
                      })
                      .catch(() => undefined)
                  }
                  title={attachment.name ? `Open ${attachment.name}` : "Open image"}
                  aria-label={attachment.name ? `Open ${attachment.name}` : `Open image ${index + 1}`}
                  className="block h-24 w-24 shrink-0 cursor-pointer overflow-hidden rounded-[8px] border border-border bg-surface transition-colors hover:border-border-hover focus:outline-none focus:ring-2 focus:ring-accent/30"
                >
                  <img
                    src={`data:${attachment.mediaType};base64,${attachment.data}`}
                    alt={attachment.name || `Attachment ${index + 1}`}
                    className="h-full w-full object-cover"
                  />
                </button>
                {attachment.width && attachment.height ? (
                  <span className="text-[11px] leading-none text-muted tabular-nums">
                    {attachment.width}×{attachment.height}
                  </span>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {attachments.length === 0 && missingCount > 0 && (
          <div
            className={`${row.text ? "mt-2 " : ""}inline-flex items-center rounded-md border border-border bg-surface px-2 py-0.5 text-xs text-muted`}
          >
            {missingCount === 1 ? "1 image" : `${missingCount} images`}
          </div>
        )}
      </div>
      <UserAvatar />
    </div>
  );
};

function AgentRowAvatar() {
  const agentId = useAppStore((state) => state.agentId) ?? "";
  const agentName = useAppStore(
    (state) => state.agents.find((agent) => agent.id === state.agentId)?.name ?? "Alice",
  );
  return <AgentAvatar id={agentId} name={agentName} size="md" />;
}

function AgentAvatarSlot({ visible }: { visible: boolean }) {
  return visible ? <AgentRowAvatar /> : <span className="w-8 shrink-0" aria-hidden="true" />;
}

const AssistantMessage = ({ row, showAvatar }: { row: ChatTextRow; showAvatar: boolean }) => (
  <div className="flex min-w-0 items-start justify-start gap-3">
    <AgentAvatarSlot visible={showAvatar} />
    <div
        className="min-w-0 max-w-[calc(100%-3rem)] rounded-2xl px-4 py-2.5 text-ink-900"
      style={{
        backgroundColor: "color-mix(in srgb, var(--color-surface-tertiary) var(--bubble-mix), transparent)",
      }}
    >
      <div className="min-w-0 break-words">
        <MDContent text={row.text} />
      </div>
    </div>
  </div>
);

function Reasoning({
  row,
  active,
  showAvatar,
}: {
  row: ChatTextRow;
  active: boolean;
  showAvatar: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex min-w-0 items-start gap-3">
      <AgentAvatarSlot visible={showAvatar} />
      <div className="min-w-0 flex-1 text-sm">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex items-center gap-1.5 text-muted hover:text-ink-700 transition-colors"
        >
          <ChevronRightIcon className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
          <span className={active ? "animate-pulse" : ""}>{active ? "Thinking" : "Thought"}</span>
        </button>
        {open && (
          <div className="mt-2 whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-ink-600">
            {row.text}
          </div>
        )}
      </div>
    </div>
  );
}

function ToolStatus({ row, running }: { row: ChatToolRow; running: boolean }) {
  if (row.result) {
    return row.result.isError ? (
      <CloseIcon className="h-3.5 w-3.5 shrink-0 text-error" />
    ) : (
      <CheckIcon className="h-3.5 w-3.5 shrink-0 text-success" />
    );
  }
  // A call with no result is only in flight while its turn is.
  return running ? (
    <Spinner className="h-3.5 w-3.5 shrink-0 text-muted" />
  ) : (
    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-muted-light" title="No result" />
  );
}

function ToolCall({
  row,
  running,
  cwd,
  showAvatar,
}: {
  row: ChatToolRow;
  running: boolean;
  cwd: string;
  showAvatar: boolean;
}) {
  const [open, setOpen] = useState(false);
  const summary = relativeToFolder(toolSummary(row.toolInput), cwd);
  const hasInput = Object.keys(row.toolInput).length > 0;

  return (
    <div className="flex min-w-0 items-start gap-3">
      <AgentAvatarSlot visible={showAvatar} />
      <div className="min-w-0 flex-1 overflow-hidden rounded-xl border border-border bg-surface-secondary text-sm">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-surface-tertiary transition-colors"
        >
          <ToolStatus row={row} running={running} />
          <span className="shrink-0 font-medium text-ink-800">{toolLabel(row.toolName)}</span>
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">{summary}</span>
          <ChevronRightIcon
            className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform ${open ? "rotate-90" : ""}`}
          />
        </button>
        {open && (
          <div className="grid gap-2 border-t border-border px-3 py-2.5">
            {hasInput && (
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-xs text-ink-700">
                {JSON.stringify(row.toolInput, null, 2)}
              </pre>
            )}
            {row.result && (
              <pre
                className={`max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-surface-tertiary p-2.5 font-mono text-xs ${row.result.isError ? "text-error" : "text-ink-700"}`}
              >
                {row.result.content || "(no output)"}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * One transcript row. `active` marks the last row of a running turn, which is
 * the only row still being written.
 */
export const TranscriptRow = memo(function TranscriptRow({
  row,
  active,
  running,
  cwd,
  showAvatar = true,
}: {
  row: ChatRow;
  active: boolean;
  running: boolean;
  /** The chat's working folder, used to shorten the paths tools report. */
  cwd: string;
  /** True on the first visible row of an agent-side block. */
  showAvatar?: boolean;
}) {
  switch (row.kind) {
    case "user":
      return <UserMessage row={row} />;
    case "assistant":
      return <AssistantMessage row={row} showAvatar={showAvatar} />;
    case "reasoning":
      return <Reasoning row={row} active={active} showAvatar={showAvatar} />;
    case "tool_call":
      return <ToolCall row={row} running={running} cwd={cwd} showAvatar={showAvatar} />;
  }
});
