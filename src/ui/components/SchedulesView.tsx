/**
 * Full-screen Schedules view — opened from the sidebar button below Skills.
 * Matches the reference chrome: centered agent header with optional back link
 * to the originating chat, intro copy, and SchedulesPanel.
 */
import { useAppStore } from "../store";
import { SchedulesPanel } from "./SchedulesPanel";

export function SchedulesView() {
  const agent = useAppStore((state) => state.agents.find((item) => item.id === state.agentId));
  const activeId = useAppStore((state) => state.activeId);
  const schedulesFromChat = useAppStore((state) => state.schedulesFromChat);
  const activeConversation = useAppStore((state) =>
    state.activeId ? state.conversations.find((item) => item.id === state.activeId) : undefined,
  );
  const openChat = useAppStore((state) => state.openChat);

  const agentName = agent?.name?.trim() || "Agent";
  const canGoBack = schedulesFromChat && activeId !== null;
  const backTitle = activeConversation?.title?.trim() || "New chat";

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag relative flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        {canGoBack && (
          <button
            type="button"
            onClick={() => openChat(activeId)}
            title={`Back to ${backTitle}`}
            className="absolute left-4 inline-flex max-w-[38%] items-center gap-1 rounded-lg px-2 py-1 text-[13px] text-muted transition-colors hover:bg-ink-900/5 hover:text-ink-900"
          >
            <span aria-hidden="true">‹</span>
            <span className="truncate">Back to {backTitle}</span>
          </button>
        )}
        <span className="truncate text-[13px] font-medium text-ink-900">
          {agentName}&apos;s schedules
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[760px] flex-col gap-5 px-6 pb-12 pt-6">
          <div className="grid gap-3 text-[13px] leading-relaxed text-muted">
            <p>
              Messages {agentName} gets on a timetable. They run while Alice Desktop is running on
              this computer.
            </p>
            <p>
              Closing the window may leave Alice Desktop running in the tray. Quitting does not
              cancel work already accepted by the runtime; server-owned schedules may continue on
              your server.
            </p>
          </div>

          <SchedulesPanel />
        </div>
      </div>
    </main>
  );
}
