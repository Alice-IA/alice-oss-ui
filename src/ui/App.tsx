import { useEffect } from "react";
import { AgentSettingsView } from "./components/AgentSettingsView";
import { ArchivedChatsView } from "./components/ArchivedChatsView";
import { AuthBanner } from "./components/AuthBanner";
import { ChatView } from "./components/ChatView";
import { ConnectorsView } from "./components/ConnectorsView";
import { FilesView } from "./components/FilesView";
import { MemoryView } from "./components/MemoryView";
import { SchedulesView } from "./components/SchedulesView";
import { SkillsView } from "./components/SkillsView";
import { NewAgentDialog } from "./components/NewAgentDialog";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { CloseIcon } from "./components/icons";
import { useAppStore } from "./store";

const NOTICE_TIMEOUT_MS = 8_000;

function Notice() {
  const notice = useAppStore((state) => state.notice);
  const setNotice = useAppStore((state) => state.setNotice);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), NOTICE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [notice, setNotice]);

  if (!notice) return null;
  return (
    <div
      role="alert"
      className="fixed left-1/2 top-4 z-[60] flex max-w-lg -translate-x-1/2 items-start gap-3 rounded-xl border border-error/20 bg-error-light px-4 py-3 shadow-elevated"
    >
      <span className="min-w-0 break-words text-sm text-error">{notice}</span>
      <button
        type="button"
        aria-label="Dismiss"
        className="shrink-0 text-error hover:opacity-70"
        onClick={() => setNotice(null)}
      >
        <CloseIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

export default function App() {
  const view = useAppStore((state) => state.view);
  // Keyed by agent so switching agents starts the memory view fresh.
  const agentId = useAppStore((state) => state.agentId);

  // Full-window settings views own the whole window (no app sidebar).
  const fullWindow = view === "settings" || view === "agentSettings";

  useEffect(() => {
    const { handleEvent, bootstrap, setNotice } = useAppStore.getState();
    // Subscribe before the first fetch so no state change is missed.
    const unsubscribe = window.bridge.onEvent(handleEvent);
    bootstrap().catch((error: unknown) => {
      setNotice(error instanceof Error ? error.message : String(error));
    });
    return unsubscribe;
  }, []);

  return (
    <div className="flex h-screen overflow-hidden bg-surface text-ink-900">
      {!fullWindow && <Sidebar />}
      {view === "memory" ? (
        <MemoryView key={agentId} />
      ) : view === "schedules" ? (
        <SchedulesView key={agentId} />
      ) : view === "archived" ? (
        <ArchivedChatsView key={agentId} />
      ) : view === "skills" ? (
        <SkillsView key={agentId} />
      ) : view === "files" ? (
        <FilesView key={agentId} />
      ) : view === "connectors" ? (
        <ConnectorsView key={agentId} />
      ) : view === "agentSettings" ? (
        <AgentSettingsView key={agentId} />
      ) : view === "settings" ? (
        <SettingsView />
      ) : (
        <ChatView />
      )}
      <NewAgentDialog />
      <AuthBanner />
      <Notice />
    </div>
  );
}
