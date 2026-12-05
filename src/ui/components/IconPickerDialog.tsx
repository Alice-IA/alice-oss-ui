import * as Dialog from "@radix-ui/react-dialog";
import { useState } from "react";
import type { ConversationSummary } from "../types";
import { CONVERSATION_ICONS, iconValue, resolveConversationIcon } from "./ConversationIcon";

const EMOJI_SHORTCUTS = ["💬", "🧠", "💡", "📌", "⚙️", "🚀", "🎯", "📚", "🛠️", "🌱", "🔒", "❤️"];

export function IconPickerDialog({
  conversation,
  value,
  onPick,
  onClose,
}: {
  conversation: ConversationSummary;
  value: string | undefined;
  onPick: (icon: string | null) => void;
  onClose: () => void;
}) {
  const [custom, setCustom] = useState("");
  const current = resolveConversationIcon(value);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-surface p-5 shadow-elevated focus:outline-none">
          <Dialog.Title className="text-base font-semibold text-ink-900">Chat icon</Dialog.Title>
          <Dialog.Description className="mt-1 truncate text-sm text-muted">
            {conversation.title || "New chat"}
          </Dialog.Description>

          <div className="mt-4 text-[11px] font-medium uppercase tracking-wider text-muted">
            Icons
          </div>
          <div className="mt-2 grid grid-cols-7 gap-1.5">
            {CONVERSATION_ICONS.map(({ id, label, Icon }) => {
              const selected = value === iconValue(id);
              return (
                <button
                  key={id}
                  type="button"
                  title={label}
                  aria-label={label}
                  aria-pressed={selected}
                  onClick={() => {
                    onPick(selected ? null : iconValue(id));
                    onClose();
                  }}
                  className={`flex h-9 items-center justify-center rounded-lg border transition-colors ${
                    selected
                      ? "border-accent bg-accent-subtle text-accent"
                      : "border-border text-ink-800 hover:bg-surface-tertiary"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </button>
              );
            })}
          </div>

          <div className="mt-4 text-[11px] font-medium uppercase tracking-wider text-muted">
            Emoji
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {EMOJI_SHORTCUTS.map((emoji) => {
              const selected = value === emoji;
              return (
                <button
                  key={emoji}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    onPick(selected ? null : emoji);
                    onClose();
                  }}
                  className={`flex h-9 w-9 items-center justify-center rounded-lg border text-base transition-colors ${
                    selected
                      ? "border-accent bg-accent-subtle"
                      : "border-border hover:bg-surface-tertiary"
                  }`}
                >
                  {emoji}
                </button>
              );
            })}
          </div>

          <form
            className="mt-3 flex items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = custom.trim();
              if (!trimmed) return;
              onPick(trimmed);
              onClose();
            }}
          >
            <input
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
              placeholder="Any emoji or short text"
              maxLength={8}
              className="field"
            />
            <button type="submit" className="button-secondary shrink-0" disabled={!custom.trim()}>
              Use
            </button>
          </form>

          <div className="mt-4 flex items-center justify-between">
            <button
              type="button"
              className="text-xs text-muted transition-colors hover:text-error disabled:opacity-40"
              disabled={!current.Icon && !current.emoji}
              onClick={() => {
                onPick(null);
                onClose();
              }}
            >
              Remove icon
            </button>
            <button type="button" className="button-secondary" onClick={onClose}>
              Done
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
