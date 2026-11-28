import { useEffect, useState } from "react";
import { relativeTime } from "../lib/format";
import { useAppStore } from "../store";
import type { ConversationSummary } from "../types";
import { RefreshIcon, Spinner } from "./icons";

/** Stable empty — avoids creating a new array reference per Zustand selector call. */
const EMPTY_ARCHIVED: ConversationSummary[] = [];

export function ArchivedChatsView() {
  const agent = useAppStore((state) => state.agents.find((item) => item.id === state.agentId));
  const agentId = useAppStore((state) => state.agentId);
  const archived = useAppStore((state) =>
    state.agentId ? (state.archivedByAgent[state.agentId] ?? EMPTY_ARCHIVED) : EMPTY_ARCHIVED,
  );
  const loading = useAppStore((state) => state.archivedLoading);
  const error = useAppStore((state) => state.archivedError);
  const refreshArchived = useAppStore((state) => state.refreshArchived);
  const restoreConversation = useAppStore((state) => state.restoreConversation);
  const openChat = useAppStore((state) => state.openChat);

  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const handleRestore = async (conversationId: string) => {
    setRestoringId(conversationId);
    try {
      await restoreConversation(conversationId);
    } finally {
      setRestoringId((current) => (current === conversationId ? null : current));
    }
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        <span className="truncate text-sm font-medium text-ink-700">
          {agent ? `${agent.name}'s archived chats` : "Archived chats"}
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-6 pb-8 pt-6">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h1 className="text-lg font-semibold text-ink-900">Archived chats</h1>
              <p className="text-sm text-muted">
                Open a chat to view its history, or restore it to the sidebar.
              </p>
            </div>
            <button
              type="button"
              disabled={!agentId || loading}
              onClick={() => void refreshArchived()}
              aria-label="Refresh archived chats"
              title="Refresh"
              className="rounded-lg p-2 text-muted transition-colors hover:bg-ink-900/8 hover:text-ink-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? <Spinner className="h-4 w-4" /> : <RefreshIcon className="h-4 w-4" />}
            </button>
          </div>

          {error && (
            <p className="mb-3 text-sm text-error" role="alert">
              {error}
            </p>
          )}

          {loading && archived.length === 0 ? (
            <p className="py-3 text-sm text-muted">Loading archived chats…</p>
          ) : !loading && !error && archived.length === 0 ? (
            <p className="py-3 text-sm text-muted">There are no archived chats.</p>
          ) : (
            <div className="grid gap-2">
              {archived.map((conversation) => (
                <div
                  key={conversation.id}
                  className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5 transition-colors hover:bg-surface-secondary"
                >
                  <button
                    type="button"
                    onClick={() => openChat(conversation.id)}
                    className="flex min-w-0 flex-1 items-center gap-3 text-left outline-none"
                  >
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink-900">
                      {conversation.title || "New chat"}
                    </span>
                    {conversation.updatedAt > 0 && (
                      <span className="shrink-0 text-xs text-muted">
                        {relativeTime(conversation.updatedAt, now)}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={restoringId === conversation.id}
                    onClick={() => void handleRestore(conversation.id)}
                    className="button-secondary shrink-0 px-3 py-1 text-xs"
                  >
                    {restoringId === conversation.id ? "Restoring…" : "Restore"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
