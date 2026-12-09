import { useEffect, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { modelLabel, relativeTime } from "../lib/format";
import { useAppStore } from "../store";
import type { ConnectionState, ConversationSummary } from "../types";
import { AgentAvatar, UserAvatar } from "./AgentAvatar";
import { IconPickerDialog } from "./IconPickerDialog";
import { ConversationIcon } from "./ConversationIcon";
import {
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  FolderIcon,
  HistoryIcon,
  MemoryIcon,
  MoreIcon,
  PlugIcon,
  PlusIcon,
  SendIcon,
  SettingsIcon,
  SkillsIcon,
  Spinner,
} from "./icons";

const isMac = window.bridge.platform === "darwin";
const MORE_EXPANDED_KEY = "sidebar:more-expanded";

const menuContent =
  "z-50 min-w-[220px] rounded-xl border border-border bg-surface p-1 shadow-elevated";
const menuItem =
  "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-800 outline-none data-[highlighted]:bg-surface-tertiary";

function AgentSwitcher() {
  const agents = useAppStore((state) => state.agents);
  const agentId = useAppStore((state) => state.agentId);
  const models = useAppStore((state) => state.models);
  const selectAgent = useAppStore((state) => state.selectAgent);
  const setNewAgentOpen = useAppStore((state) => state.setNewAgentOpen);
  const openAgentSettings = useAppStore((state) => state.openAgentSettings);
  const connection = useAppStore((state) => state.connection);
  const current = agents.find((agent) => agent.id === agentId);
  const status = connectionStatus(connection);

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        disabled={!current}
        onClick={openAgentSettings}
        className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors outline-none hover:bg-ink-900/5 disabled:cursor-not-allowed disabled:opacity-50"
        title="Agent settings"
      >
        {current ? (
          <span className="relative shrink-0" title={status.detail}>
            <AgentAvatar id={current.id} name={current.name} />
            <span
              className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--color-sidebar)] ${status.dotClass}`}
            />
          </span>
        ) : (
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-tertiary text-xs font-semibold text-muted">
            ?
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-ink-900">
            {current?.name ?? "No agent"}
          </span>
          <span className="block truncate text-xs text-muted">
            {current ? modelLabel(current.model, models) : "Create an agent to begin"}
          </span>
        </span>
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          disabled={agents.length === 0}
          aria-label="Switch agent"
          title="Switch agent"
          className="shrink-0 rounded-lg p-1.5 text-muted transition-colors outline-none hover:bg-surface-tertiary hover:text-ink-900 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ChevronDownIcon className="h-4 w-4" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={menuContent} align="end" sideOffset={6}>
            <DropdownMenu.Label className="px-3 pb-1 pt-1.5 text-[11px] font-medium uppercase tracking-wider text-muted">
              Agents
            </DropdownMenu.Label>
            {agents.map((agent) => (
              <DropdownMenu.Item
                key={agent.id}
                className={menuItem}
                onSelect={() => {
                  if (agent.id !== agentId) void selectAgent(agent.id);
                }}
              >
                <AgentAvatar id={agent.id} name={agent.name} size="sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-ink-900">{agent.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {modelLabel(agent.model, models)}
                  </span>
                </span>
                {agent.id === agentId && <CheckIcon className="h-4 w-4 shrink-0 text-accent" />}
              </DropdownMenu.Item>
            ))}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <button
        type="button"
        onClick={() => setNewAgentOpen(true)}
        aria-label="New agent"
        title="New agent"
        className="shrink-0 rounded-lg p-1.5 text-muted transition-colors hover:bg-surface-tertiary hover:text-ink-900"
      >
        <PlusIcon className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Stable empty — a fresh [] per snapshot re-renders forever (lesson #625). */
const NO_MONITORS: Array<{ id: string; name: string; status?: string }> = [];


function ConversationItem({
  conversation,
  now,
  pinned,
  icon,
  onTogglePin,
  onPickIcon,
  onRename,
  onResume,
}: {
  conversation: ConversationSummary;
  now: number;
  pinned: boolean;
  icon: string | undefined;
  onTogglePin: (conversation: ConversationSummary) => void;
  onPickIcon: (conversation: ConversationSummary) => void;
  onRename: (conversation: ConversationSummary) => void;
  onResume: (conversation: ConversationSummary) => void;
}) {
  const active = useAppStore(
    (state) => state.view === "chat" && state.activeId === conversation.id,
  );
  const running = useAppStore((state) => state.chats[conversation.id]?.running ?? false);
  const monitorSchedules = useAppStore(
    (state) => state.monitorSchedules[conversation.id] ?? NO_MONITORS,
  );
  const waiting = useAppStore((state) => (state.chats[conversation.id]?.approvals.length ?? 0) > 0);
  const openChat = useAppStore((state) => state.openChat);
  const archiveConversation = useAppStore((state) => state.archiveConversation);
  const isMain = Boolean(conversation.isDefault);

  return (
    <div
      className={`group relative flex items-center rounded-lg border transition-colors ${active ? "border-border bg-surface-tertiary" : "border-transparent hover:bg-ink-900/5"}`}
    >
      <button
        type="button"
        onClick={() => openChat(conversation.id)}
        className="flex min-w-0 flex-1 items-center gap-2 p-2.5 text-left outline-none"
      >
        <ConversationIcon value={icon} className="h-3.5 w-3.5 shrink-0 text-muted" />
        <span
          className={`min-w-0 flex-1 truncate text-sm ${active ? "text-ink-900" : "text-ink-800"} ${isMain ? "font-semibold" : ""}`}
        >
          {conversation.title || "New chat"}
          {monitorSchedules.length > 0 && (
            <span
              title={monitorSchedules.map((s) => s.name).join(", ")}
              className="ml-1.5 inline-flex items-center rounded-full border border-accent/40 px-1.5 py-0.5 text-[10px] font-medium text-accent align-middle"
            >
              ● {monitorSchedules.length}
            </span>
          )}
        </span>
        {running ? (
          waiting ? (
            <span className="h-2 w-2 shrink-0 rounded-full bg-warning" title="Waiting for you" />
          ) : (
            <Spinner className="h-3.5 w-3.5 shrink-0 text-muted" />
          )
        ) : (
          <span className="shrink-0 text-xs text-muted-light group-hover:hidden">
            {relativeTime(conversation.updatedAt, now)}
          </span>
        )}
      </button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger
          aria-label="Chat options"
          className="mr-1 hidden shrink-0 rounded-md p-1 text-muted hover:bg-ink-900/10 hover:text-ink-800 group-hover:block data-[state=open]:block outline-none"
        >
          <MoreIcon className="h-4 w-4" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content className={menuContent} align="start" sideOffset={6}>
            <DropdownMenu.Item className={menuItem} onSelect={() => onTogglePin(conversation)}>
              {pinned ? "Unpin" : "Pin to top"}
            </DropdownMenu.Item>
            <DropdownMenu.Item className={menuItem} onSelect={() => onPickIcon(conversation)}>
              Change icon
            </DropdownMenu.Item>
            {isMain ? null : (
              <DropdownMenu.Item className={menuItem} onSelect={() => onRename(conversation)}>
                Rename
              </DropdownMenu.Item>
            )}
            <DropdownMenu.Item className={menuItem} onSelect={() => onResume(conversation)}>
              Resume in Letta Code
            </DropdownMenu.Item>
            {isMain ? null : (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Item
                  className={`${menuItem} text-error`}
                  onSelect={() => void archiveConversation(conversation.id)}
                >
                  Archive
                </DropdownMenu.Item>
              </>
            )}
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
    </div>
  );
}

/**
 * Connection state folded into a dot on the agent avatar. The footer used to
 * spell out the backend ("Letta Cloud", a ws:// URL); that line is reserved for
 * the signed-in account, so the state moves here and the detail into the
 * tooltip.
 */
function connectionStatus(connection: ConnectionState | null): {
  dotClass: string;
  detail: string;
} {
  if (!connection || connection.status === "connecting") {
    return { dotClass: "bg-muted-light animate-pulse", detail: "Connecting…" };
  }
  if (connection.status === "ready") {
    return { dotClass: "bg-success", detail: connection.detail };
  }
  return { dotClass: "bg-error", detail: connection.error };
}


const dialogOverlay = "fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px]";
const dialogContent =
  "fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-surface p-5 shadow-elevated focus:outline-none";

function RenameDialog({
  conversation,
  onClose,
}: {
  conversation: ConversationSummary;
  onClose: () => void;
}) {
  const renameConversation = useAppStore((state) => state.renameConversation);
  const [title, setTitle] = useState(conversation.title);

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={dialogContent} aria-describedby={undefined}>
          <Dialog.Title className="text-base font-semibold text-ink-900">Rename chat</Dialog.Title>
          <form
            className="mt-3 grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              if (title.trim()) void renameConversation(conversation.id, title);
              onClose();
            }}
          >
            <input
              autoFocus
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              className="field"
            />
            <div className="flex justify-end gap-2">
              <button type="button" className="button-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="button-primary" disabled={!title.trim()}>
                Rename
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function ResumeDialog({
  conversation,
  onClose,
}: {
  conversation: ConversationSummary;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  // Main chat is the agent's default thread: it is addressed by agent, not by a
  // conversation id.
  const command = conversation.isDefault
    ? `letta --agent ${conversation.agentId}`
    : `letta --conv ${conversation.id}`;

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className={dialogOverlay} />
        <Dialog.Content className={dialogContent}>
          <Dialog.Title className="text-base font-semibold text-ink-900">
            Resume in Letta Code
          </Dialog.Title>
          <Dialog.Description className="mt-1 text-sm text-muted">
            Run this in a terminal to continue the chat from the command line.
          </Dialog.Description>
          <div className="mt-3 flex items-center gap-2 rounded-xl bg-surface-tertiary px-3 py-2">
            <code className="min-w-0 flex-1 break-all font-mono text-xs text-ink-900">{command}</code>
            <button
              type="button"
              className="button-secondary shrink-0"
              onClick={() => {
                void navigator.clipboard.writeText(command).then(() => setCopied(true));
              }}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Sidebar() {
  const rawConversations = useAppStore((state) => state.conversations);
  const pinnedConversations = useAppStore((state) => state.pinnedConversations);
  const conversationIcons = useAppStore((state) => state.conversationIcons);
  const setConversationIcon = useAppStore((state) => state.setConversationIcon);
  const readCursors = useAppStore((state) => state.readCursors);
  const markAllRead = useAppStore((state) => state.markAllRead);
  const togglePinnedConversation = useAppStore((state) => state.togglePinnedConversation);
  const conversations = [...rawConversations].sort((a, b) => {
    const pa = pinnedConversations.includes(a.id) ? 0 : 1;
    const pb = pinnedConversations.includes(b.id) ? 0 : 1;
    return pa - pb;
  });
  const conversationsLoaded = useAppStore((state) => state.conversationsLoaded);
  const conversationsLoading = useAppStore((state) => state.conversationsLoading);
  const conversationsRefreshing = useAppStore((state) => state.conversationsRefreshing);
  const agentId = useAppStore((state) => state.agentId);
  const openChat = useAppStore((state) => state.openChat);
  const openMemory = useAppStore((state) => state.openMemory);
  const openSchedules = useAppStore((state) => state.openSchedules);
  const openArchived = useAppStore((state) => state.openArchived);
  const openSkills = useAppStore((state) => state.openSkills);
  const openFiles = useAppStore((state) => state.openFiles);
  const openConnectors = useAppStore((state) => state.openConnectors);
  const schedulesOpen = useAppStore((state) => state.view === "schedules");
  const openSettings = useAppStore((state) => state.openSettings);
  const authEmail = useAppStore((state) => state.authEmail);
  const memoryOpen = useAppStore((state) => state.view === "memory");
  const archivedOpen = useAppStore((state) => state.view === "archived");
  const skillsOpen = useAppStore((state) => state.view === "skills");
  const filesOpen = useAppStore((state) => state.view === "files");
  const connectorsOpen = useAppStore((state) => state.view === "connectors");
  const inChat = useAppStore((state) => state.view === "chat");
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [resuming, setResuming] = useState<ConversationSummary | null>(null);
  const [pickingIcon, setPickingIcon] = useState<ConversationSummary | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [moreOpen, setMoreOpen] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(MORE_EXPANDED_KEY) === "true";
    } catch {
      return false;
    }
  });
  const [filter, setFilter] = useState<"all" | "starred">("all");

  const toggleMore = () => {
    setMoreOpen((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MORE_EXPANDED_KEY, String(next));
      } catch {
        // ignore storage failures
      }
      return next;
    });
  };

  // Keep the relative timestamps fresh.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const [query, setQuery] = useState("");
  const visibleConversations = conversations.filter((conversation) => {
    if (filter === "starred" && !pinnedConversations.includes(conversation.id)) return false;
    if (query.trim()) {
      return (conversation.title || "New chat")
        .toLowerCase()
        .includes(query.trim().toLowerCase());
    }
    return true;
  });

  // Pinned rows live in their own section so CHATS below stays a chronological
  // feed. The section only exists once something is pinned — an empty Pinned
  // header above a full CHATS list is noise.
  const pinnedVisible = visibleConversations.filter((conversation) =>
    pinnedConversations.includes(conversation.id),
  );
  const unpinnedVisible = visibleConversations.filter(
    (conversation) => !pinnedConversations.includes(conversation.id),
  );

  const navRowBase =
    "mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm transition-colors";
  const navRowDisabled = `${navRowBase} text-ink-800 opacity-50 cursor-not-allowed`;

  return (
    <aside
      className={`relative z-10 flex w-[272px] shrink-0 flex-col border-r border-border ${inChat ? "" : "bg-sidebar"}`}
      style={
        inChat
          ? { backgroundColor: "color-mix(in srgb, var(--color-sidebar) var(--sidebar-mix), transparent)" }
          : undefined
      }
    >
      <div className={`app-drag shrink-0 ${isMac ? "h-12" : "h-3"}`} />
      <div className="px-2.5">
        <AgentSwitcher />
        <button
          type="button"
          disabled={!agentId}
          onClick={() => openChat(null)}
          className="mt-2 flex w-full items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-medium text-ink-800 transition-colors hover:bg-surface-tertiary disabled:cursor-not-allowed disabled:opacity-50"
        >
          <PlusIcon className="h-4 w-4 shrink-0" />
          New chat
          <kbd className="ml-auto font-sans text-xs text-muted-light">{isMac ? "⌘N" : "Ctrl+N"}</kbd>
        </button>
        <button
          type="button"
          disabled={!agentId}
          onClick={openMemory}
          aria-pressed={memoryOpen}
          className={`${navRowBase} disabled:cursor-not-allowed disabled:opacity-50 ${memoryOpen ? "bg-accent-subtle font-medium text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
        >
          <MemoryIcon className="h-4 w-4 shrink-0" />
          Memory
        </button>
        <button
          type="button"
          disabled={!agentId}
          onClick={openSkills}
          aria-pressed={skillsOpen}
          className={`${navRowBase} disabled:cursor-not-allowed disabled:opacity-50 ${skillsOpen ? "bg-accent-subtle font-medium text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
        >
          <SkillsIcon className="h-4 w-4 shrink-0" />
          Skills
        </button>
        <button
          type="button"
          disabled={!agentId}
          onClick={openSchedules}
          aria-pressed={schedulesOpen}
          className={`${navRowBase} disabled:cursor-not-allowed disabled:opacity-50 ${schedulesOpen ? "bg-accent-subtle font-medium text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
        >
          <ClockIcon className="h-4 w-4 shrink-0" />
          Schedules
        </button>
        <button
          type="button"
          disabled
          title="Calendar is not available yet"
          className={navRowDisabled}
        >
          <CalendarIcon className="h-4 w-4 shrink-0" />
          Calendar
        </button>

        <button
          type="button"
          onClick={toggleMore}
          aria-expanded={moreOpen}
          className={`${navRowBase} text-muted hover:bg-ink-900/5 hover:text-ink-800`}
        >
          {moreOpen ? (
            <ChevronDownIcon className="h-4 w-4 shrink-0" />
          ) : (
            <ChevronRightIcon className="h-4 w-4 shrink-0" />
          )}
          More
        </button>
        {moreOpen && (
          <div className="pl-3">
            <button
              type="button"
              disabled
              title="Channels is not available yet"
              className={navRowDisabled}
            >
              <SendIcon className="h-4 w-4 shrink-0" />
              Channels
            </button>
            <button
              type="button"
              disabled={!agentId}
              onClick={openConnectors}
              aria-pressed={connectorsOpen}
              className={`${navRowBase} disabled:cursor-not-allowed disabled:opacity-50 ${connectorsOpen ? "bg-accent-subtle font-medium text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
            >
              <PlugIcon className="h-4 w-4 shrink-0" />
              Connectors
            </button>
            <button
              type="button"
              disabled={!agentId}
              onClick={openFiles}
              aria-pressed={filesOpen}
              className={`${navRowBase} disabled:cursor-not-allowed disabled:opacity-50 ${filesOpen ? "bg-accent-subtle font-medium text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
            >
              <FolderIcon className="h-4 w-4 shrink-0" />
              Files
            </button>
            <button
              type="button"
              disabled={!agentId}
              onClick={openArchived}
              aria-pressed={archivedOpen}
              className={`${navRowBase} disabled:cursor-not-allowed disabled:opacity-50 ${archivedOpen ? "bg-accent-subtle font-medium text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
            >
              <HistoryIcon className="h-4 w-4 shrink-0" />
              Archived chats
            </button>
          </div>
        )}
      </div>

      {/* One scroll container for search, filters, the CHATS label and the list,
          so the whole middle of the sidebar scrolls as a unit. */}
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-2.5 pb-2">
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search chats…"
          className="h-[30px] w-full rounded-xl border border-border bg-surface-secondary px-3 py-1.5 text-xs leading-4 text-ink-900 placeholder:text-muted focus:border-border-hover focus:outline-none"
        />
        <div className="mt-2 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setFilter("all")}
            aria-pressed={filter === "all"}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${filter === "all" ? "bg-surface-tertiary text-ink-900" : "text-muted hover:text-ink-800"}`}
          >
            All chats
          </button>
          <button
            type="button"
            onClick={() => setFilter("starred")}
            aria-pressed={filter === "starred"}
            className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${filter === "starred" ? "bg-surface-tertiary text-ink-900" : "text-muted hover:text-ink-800"}`}
          >
            Starred
          </button>
        </div>
        {Object.values(readCursors).length > 0 && (
          <div className="mt-1.5">
            <button
              type="button"
              onClick={markAllRead}
              title="Mark all conversations as read"
              className="rounded-md px-1.5 py-0.5 text-xs text-muted transition-colors hover:bg-ink-900/5 hover:text-ink-900"
            >
              Mark all read
            </button>
          </div>
        )}
        <button
          type="button"
          disabled
          title="Multi-select archive is not available yet"
          className="mt-1.5 flex w-full items-center gap-2 rounded-lg px-2 py-1 text-xs text-muted opacity-50 cursor-not-allowed"
        >
          <HistoryIcon className="h-3.5 w-3.5 shrink-0" />
          Archive several...
        </button>
        {pinnedVisible.length > 0 ? (
          <>
            <div className="mt-3 pl-2.5 text-[11px] font-medium uppercase tracking-wider text-muted">
              Pinned
            </div>
            <div className="mt-1 flex flex-col gap-0.5">
              {pinnedVisible.map((conversation) => (
                <ConversationItem
                  key={conversation.id}
                  conversation={conversation}
                  now={now}
                  pinned
                  icon={conversationIcons[conversation.id]}
                  onTogglePin={(item) => togglePinnedConversation(item.id)}
                  onPickIcon={setPickingIcon}
                  onRename={setRenaming}
                  onResume={setResuming}
                />
              ))}
            </div>
          </>
        ) : null}

        <div className="mt-3 pl-2.5 text-[11px] font-medium uppercase tracking-wider text-muted">
          CHATS
        </div>

        {agentId && conversationsLoaded && unpinnedVisible.length === 0 && query.trim() && (
          <p className="px-2.5 py-3 text-xs text-muted">No chats match "{query.trim()}".</p>
        )}
        {agentId && conversationsLoaded && unpinnedVisible.length === 0 && !query.trim() && filter === "starred" && conversations.length > 0 && pinnedVisible.length === 0 && (
          <p className="px-2.5 py-3 text-xs text-muted">No starred chats yet.</p>
        )}
        {agentId && conversationsLoading && (
          <p className="px-2.5 py-3 text-xs text-muted">Loading chats…</p>
        )}
        {agentId && conversationsRefreshing && conversations.length > 0 && (
          <p className="px-2.5 py-1.5 text-xs text-muted">Loading remaining chats…</p>
        )}
        {agentId && !conversationsLoading && conversationsLoaded && conversations.length === 0 && !query.trim() && (
          <p className="px-2.5 py-3 text-xs text-muted">No chats yet.</p>
        )}
        <div className="flex flex-col gap-0.5">
          {unpinnedVisible.map((conversation) => (
            <ConversationItem
              key={conversation.id}
              conversation={conversation}
              now={now}
              pinned={false}
              icon={conversationIcons[conversation.id]}
              onTogglePin={(item) => togglePinnedConversation(item.id)}
              onPickIcon={setPickingIcon}
              onRename={setRenaming}
              onResume={setResuming}
            />
          ))}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 border-t border-border px-2.5 py-2">
        {(() => {
          const accountEmail = authEmail?.trim() ?? "";
          const accountLabel = accountEmail || "Cuenta";
          const atIndex = accountEmail.indexOf("@");
          const fallbackName =
            (atIndex >= 0 ? accountEmail.slice(0, atIndex) : accountEmail).trim() || undefined;
          return (
            <button
              type="button"
              onClick={() => openSettings("general")}
              aria-label={accountEmail ? `Account ${accountEmail}` : "Cuenta"}
              title={accountLabel}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition-colors outline-none hover:bg-ink-900/5"
            >
              <UserAvatar fallbackName={fallbackName} />
              <span className="min-w-0 flex-1 truncate text-xs text-muted" title={accountLabel}>
                {accountLabel}
              </span>
            </button>
          );
        })()}
        <button
          type="button"
          onClick={() => openSettings("general")}
          aria-label="Settings"
          title="Settings"
          className="shrink-0 rounded-lg p-1.5 text-muted hover:bg-ink-900/8 hover:text-ink-800 transition-colors"
        >
          <SettingsIcon className="h-4 w-4" />
        </button>
      </div>

      {renaming && <RenameDialog conversation={renaming} onClose={() => setRenaming(null)} />}
      {resuming && <ResumeDialog conversation={resuming} onClose={() => setResuming(null)} />}
      {pickingIcon && (
        <IconPickerDialog
          conversation={pickingIcon}
          value={conversationIcons[pickingIcon.id]}
          onPick={(icon) => setConversationIcon(pickingIcon.id, icon)}
          onClose={() => setPickingIcon(null)}
        />
      )}
    </aside>
  );
}
