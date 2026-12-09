import { useEffect } from "react";
import { AgentSettingsView } from "./components/AgentSettingsView";
import { ArchivedChatsView } from "./components/ArchivedChatsView";
import { AuthBanner } from "./components/AuthBanner";
import { BrainDebugView } from "./components/BrainDebugView";
import { ChatView } from "./components/ChatView";
import { ConnectorsView } from "./components/ConnectorsView";
import { FilesView } from "./components/FilesView";
import { AuthCheckingView, AuthRetryView, LoginView } from "./components/LoginView";
import { MemoryView } from "./components/MemoryView";
import { SchedulesView } from "./components/SchedulesView";
import { SkillsView } from "./components/SkillsView";
import { NewAgentDialog } from "./components/NewAgentDialog";
import { SettingsView } from "./components/SettingsView";
import { Sidebar } from "./components/Sidebar";
import { CloseIcon } from "./components/icons";
import { TEXT_SIZE_ZOOM, applyAppearanceToDocument, backgroundScrimOpacity, clampBlur } from "./lib/appearance";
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

function AuthenticatedApp() {
  const view = useAppStore((state) => state.view);
  // Keyed by agent so switching agents starts the memory view fresh.
  const agentId = useAppStore((state) => state.agentId);
  const backgroundUrl = useAppStore((state) => state.appearancePreferences.backgroundUrl);
  const backgroundBlur = useAppStore((state) => state.appearancePreferences.backgroundBlur);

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

  // The same conversation can be written from another client — the CLI, another
  // machine, chat.letta.com. The app only streams turns it started itself, so
  // nothing pushes those messages here. Poll the tail while the window is
  // visible, and immediately on focus. refreshChatTail merges, so repeated
  // polls cannot duplicate rows.
  useEffect(() => {
    const TAIL_POLL_MS = 4_000;
    const refresh = () => {
      const { activeId, view: currentView, refreshChatTail } = useAppStore.getState();
      if (currentView !== "chat" || !activeId) return;
      if (document.visibilityState !== "visible") return;
      void refreshChatTail(activeId);
    };
    const timer = window.setInterval(refresh, TAIL_POLL_MS);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  return (
    <>
      {view === "chat" && backgroundUrl && (
        <>
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            <div
              className="h-full w-full scale-105 bg-cover bg-center"
              style={{
                backgroundImage: `url("${backgroundUrl}")`,
                filter: `blur(${clampBlur(backgroundBlur)}px)`,
              }}
            />
          </div>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-[272px] right-0"
            style={{
              backgroundColor: "var(--color-surface)",
              opacity: backgroundScrimOpacity(backgroundBlur),
            }}
          />
        </>
      )}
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
    </>
  );
}

export default function App() {
  const isBrainDebug =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("debug") === "brain";
  const authStatus = useAppStore((state) => state.authStatus);
  const authNetworkError = useAppStore((state) => state.authNetworkError);
  const checkAuthSession = useAppStore((state) => state.checkAuthSession);
  const theme = useAppStore((state) => state.appearancePreferences.theme);
  const accentColor = useAppStore((state) => state.appearancePreferences.accentColor);
  const textSize = useAppStore((state) => state.appearancePreferences.textSize);
  const zoom = TEXT_SIZE_ZOOM[textSize] ?? 1;

  useEffect(() => {
    if (isBrainDebug) return;
    void checkAuthSession();
  }, [isBrainDebug, checkAuthSession]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => applyAppearanceToDocument({ theme, accentColor }, media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [theme, accentColor]);

  if (isBrainDebug) {
    return <BrainDebugView />;
  }

  return (
    <div
      className="relative flex overflow-hidden bg-surface text-ink-900"
      style={
        zoom === 1
          ? { height: "100vh", width: "100vw" }
          : { zoom, height: `calc(100vh / ${zoom})`, width: `calc(100vw / ${zoom})` }
      }
    >
      {authStatus === "checking" ? (
        <AuthCheckingView />
      ) : authStatus === "network_error" ? (
        <AuthRetryView
          message={authNetworkError ?? "Could not verify your session. Check your connection and try again."}
          onRetry={() => void checkAuthSession()}
        />
      ) : authStatus === "unauthenticated" ? (
        <LoginView />
      ) : (
        <AuthenticatedApp />
      )}
    </div>
  );
}
