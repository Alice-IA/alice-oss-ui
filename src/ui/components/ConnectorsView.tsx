import { useEffect, useMemo, useState } from "react";
import { groupMcpTools, isConnectorReady } from "../lib/connectors";
import { useAppStore } from "../store";
import type {
  AgentMcpServerSummary,
  ComposioConnectedAccount,
  ComposioToolkit,
  CustomMcpServerInput,
} from "../types";
import { ChevronDownIcon, ChevronRightIcon, PlusIcon, Spinner } from "./icons";

const EMPTY_SERVERS: AgentMcpServerSummary[] = [];
const EMPTY_ACCOUNTS: ComposioConnectedAccount[] = [];
const CATEGORY_CARD_LIMIT = 6;

type KeyValueRow = { key: string; value: string };

function formatCategoryLabel(raw: string): string {
  const cleaned = raw.trim().replace(/[-_]+/g, " ");
  if (!cleaned) return "Other";
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function ToolkitTile({
  name,
  logo,
}: {
  name: string;
  logo?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  if (logo && !imgFailed) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-surface-secondary p-1.5">
        <img
          src={logo}
          alt={name}
          onError={() => setImgFailed(true)}
          className="h-full w-full object-contain"
        />
      </div>
    );
  }

  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-tertiary text-sm font-semibold text-muted">
      {(name.trim().charAt(0) || "?").toUpperCase()}
    </div>
  );
}

function CustomMcpForm({
  onSubmit,
  onCancel,
}: {
  onSubmit: (input: CustomMcpServerInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [transport, setTransport] = useState<"http" | "sse" | "stdio">("http");
  const [url, setUrl] = useState("");
  const [command, setCommand] = useState("");
  const [argsText, setArgsText] = useState("");
  const [rows, setRows] = useState<KeyValueRow[]>([{ key: "", value: "" }]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const kv: Record<string, string> = {};
    for (const row of rows) {
      const k = row.key.trim();
      if (k) kv[k] = row.value;
    }

    const input: CustomMcpServerInput =
      transport === "stdio"
        ? {
            name,
            transport: "stdio",
            command,
            args: argsText
              .split(/\s+/)
              .map((part) => part.trim())
              .filter(Boolean),
            ...(Object.keys(kv).length > 0 ? { env: kv } : {}),
          }
        : {
            name,
            transport,
            url,
            ...(Object.keys(kv).length > 0 ? { headers: kv } : {}),
          };

    try {
      await onSubmit(input);
      onCancel();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="grid gap-3 rounded-xl border border-border bg-surface-secondary p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink-900">Add custom MCP</span>
        <button type="button" onClick={onCancel} className="text-xs text-muted hover:text-ink-800">
          Cancel
        </button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1">
          <span className="text-xs font-medium text-ink-700">Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="my-mcp-server"
            className="field font-mono"
            required
          />
        </label>
        <label className="grid gap-1">
          <span className="text-xs font-medium text-ink-700">Transport</span>
          <select
            value={transport}
            onChange={(e) => setTransport(e.target.value as "http" | "sse" | "stdio")}
            className="field"
          >
            <option value="http">HTTP</option>
            <option value="sse">SSE</option>
            <option value="stdio">Stdio</option>
          </select>
        </label>
      </div>

      {transport === "stdio" ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1">
            <span className="text-xs font-medium text-ink-700">Command</span>
            <input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="npx"
              className="field font-mono"
              required
            />
          </label>
          <label className="grid gap-1">
            <span className="text-xs font-medium text-ink-700">Arguments</span>
            <input
              value={argsText}
              onChange={(e) => setArgsText(e.target.value)}
              placeholder="-y @modelcontextprotocol/server-github"
              className="field font-mono"
            />
          </label>
        </div>
      ) : (
        <label className="grid gap-1">
          <span className="text-xs font-medium text-ink-700">Server URL</span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://example.com/mcp"
            className="field font-mono"
            required
          />
        </label>
      )}

      <div className="grid gap-2">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-ink-700">
            {transport === "stdio" ? "Environment variables" : "Headers"}
          </span>
          <button
            type="button"
            onClick={() => setRows((prev) => [...prev, { key: "", value: "" }])}
            className="text-xs text-accent hover:underline"
          >
            + Add row
          </button>
        </div>
        {rows.map((row, idx) => (
          <div key={idx} className="flex gap-2">
            <input
              value={row.key}
              onChange={(e) =>
                setRows((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item)),
                )
              }
              placeholder={transport === "stdio" ? "API_KEY" : "Authorization"}
              className="field flex-1 font-mono text-xs"
            />
            <input
              value={row.value}
              onChange={(e) =>
                setRows((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item)),
                )
              }
              placeholder="Value"
              className="field flex-1 font-mono text-xs"
            />
            {rows.length > 1 && (
              <button
                type="button"
                onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                className="px-2 text-xs text-muted hover:text-error"
              >
                Remove
              </button>
            )}
          </div>
        ))}
      </div>

      {error && (
        <p className="text-xs text-error" role="alert">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button type="submit" disabled={saving} className="button-primary px-4 py-1.5 text-xs">
          {saving ? "Saving…" : "Save to settings.json"}
        </button>
      </div>
    </form>
  );
}

export function ConnectorsView() {
  const agentId = useAppStore((state) => state.agentId);
  const activeAgent = useAppStore((state) =>
    state.agents.find((agent) => agent.id === state.agentId),
  );
  const agentName = activeAgent?.name?.trim() || "Agent";
  const settings = useAppStore((state) => state.settings);
  const openSettings = useAppStore((state) => state.openSettings);
  const snapshot = useAppStore((state) =>
    state.activeId ? state.conversationSystem[state.activeId] : undefined,
  );
  const configuredServers = useAppStore((state) =>
    state.agentId ? (state.agentMcpServers[state.agentId] ?? EMPTY_SERVERS) : EMPTY_SERVERS,
  );
  const activeAccounts = useAppStore((state) =>
    state.agentId ? (state.composioAccounts[state.agentId] ?? EMPTY_ACCOUNTS) : EMPTY_ACCOUNTS,
  );
  const expiredAccounts = useAppStore((state) =>
    state.agentId
      ? (state.composioExpiredAccounts[state.agentId] ?? EMPTY_ACCOUNTS)
      : EMPTY_ACCOUNTS,
  );
  const sessionState = useAppStore((state) =>
    state.agentId ? state.composioSessionState[state.agentId] : undefined,
  );
  const storedEnabledToolkits = useAppStore((state) =>
    state.agentId ? state.composioEnabledToolkits[state.agentId] : undefined,
  );
  const toggleBusyMap = useAppStore((state) => state.composioToggleBusy);
  const connectorsLoading = useAppStore((state) => state.connectorsLoading);
  const connectorsError = useAppStore((state) => state.connectorsError);
  const toolkits = useAppStore((state) => state.composioToolkits);
  const nextCursor = useAppStore((state) => state.composioNextCursor);
  const totalItems = useAppStore((state) => state.composioTotalItems);
  const composioSearch = useAppStore((state) => state.composioSearch);
  const toolkitsLoading = useAppStore((state) => state.composioToolkitsLoading);
  const toolkitsError = useAppStore((state) => state.composioToolkitsError);
  const connectState = useAppStore((state) => state.composioConnectState);

  const refreshConnectors = useAppStore((state) => state.refreshConnectors);
  const refreshComposioSessionState = useAppStore((state) => state.refreshComposioSessionState);
  const loadComposioToolkits = useAppStore((state) => state.loadComposioToolkits);
  const connectComposioToolkit = useAppStore((state) => state.connectComposioToolkit);
  const cancelComposioConnect = useAppStore((state) => state.cancelComposioConnect);
  const toggleComposioToolkit = useAppStore((state) => state.toggleComposioToolkit);
  const setComposioMasterEnabled = useAppStore((state) => state.setComposioMasterEnabled);
  const addCustomMcpServer = useAppStore((state) => state.addCustomMcpServer);

  const [searchInput, setSearchInput] = useState(composioSearch);
  const [customOpen, setCustomOpen] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Record<string, boolean>>({});
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const hasComposioKey = Boolean(settings?.hasComposioApiKey);
  const masterOn = configuredServers.some((server) => server.name === "composio");
  const customServers = useMemo(
    () => configuredServers.filter((server) => server.name !== "composio"),
    [configuredServers],
  );
  const sessionUnreadable = sessionState?.status === "unreadable";
  const effectiveEnabledList =
    storedEnabledToolkits ??
    (sessionState?.status === "ok" ? sessionState.enabledToolkits : null);
  const masterBusy = agentId ? Boolean(toggleBusyMap[`${agentId}:__master__`]) : false;

  useEffect(() => {
    void refreshConnectors();
  }, [agentId, refreshConnectors]);

  useEffect(() => {
    if (hasComposioKey && toolkits.length === 0 && !toolkitsLoading && !toolkitsError) {
      void loadComposioToolkits({ search: "" });
    }
  }, [hasComposioKey, toolkits.length, toolkitsLoading, toolkitsError, loadComposioToolkits]);

  // Debounced live search when typing into Browse search pill.
  useEffect(() => {
    if (!hasComposioKey) return;
    if (searchInput === composioSearch) return;
    const timer = window.setTimeout(() => {
      void loadComposioToolkits({ search: searchInput, append: false });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [hasComposioKey, searchInput, composioSearch, loadComposioToolkits]);

  // Close loopback OAuth callback server if user leaves the view mid-flow.
  useEffect(() => {
    return () => {
      if (useAppStore.getState().composioConnectState.status === "waiting") {
        useAppStore.getState().cancelComposioConnect();
      }
    };
  }, []);

  const toolkitBySlug = useMemo(() => {
    const map = new Map<string, ComposioToolkit>();
    for (const item of toolkits) {
      map.set(item.slug, item);
    }
    return map;
  }, [toolkits]);

  const activeBySlug = useMemo(() => {
    const map = new Map<string, ComposioConnectedAccount>();
    for (const account of activeAccounts) {
      map.set(account.toolkitSlug, account);
    }
    return map;
  }, [activeAccounts]);

  const expiredBySlug = useMemo(() => {
    const map = new Map<string, ComposioConnectedAccount>();
    for (const account of expiredAccounts) {
      map.set(account.toolkitSlug, account);
    }
    return map;
  }, [expiredAccounts]);

  const categorizedToolkits = useMemo(() => {
    const groups = new Map<string, ComposioToolkit[]>();
    for (const item of toolkits) {
      const cat = formatCategoryLabel(item.categories[0] ?? "Other");
      const existing = groups.get(cat);
      if (existing) existing.push(item);
      else groups.set(cat, [item]);
    }
    return Array.from(groups.entries()).map(([category, items]) => ({ category, items }));
  }, [toolkits]);

  const toolGroups = useMemo(
    () => (snapshot ? groupMcpTools(snapshot.tools) : []),
    [snapshot],
  );
  const mcpToolCount = useMemo(
    () => toolGroups.reduce((sum, group) => sum + group.tools.length, 0),
    [toolGroups],
  );

  const toggleRowExpanded = (key: string) => {
    setExpandedRows((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const resolveDisplayName = (slug: string) => toolkitBySlug.get(slug)?.name ?? slug;

  const waitingDisplayName =
    connectState.status === "waiting"
      ? (toolkitBySlug.get(connectState.toolkitSlug)?.name ??
        connectState.toolkitName ??
        connectState.toolkitSlug)
      : "";

  const addCustomCard = (
    <button
      type="button"
      disabled={!agentId}
      onClick={() => setCustomOpen((open) => !open)}
      className="flex items-center gap-3 rounded-xl border border-dashed border-border px-3.5 py-3 text-left transition-colors hover:border-ink-500/50 hover:bg-surface-secondary disabled:cursor-not-allowed disabled:opacity-50"
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-border bg-surface-secondary text-muted">
        <PlusIcon className="h-4 w-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[14px] font-semibold text-ink-900">Add custom MCP</div>
        <p className="mt-0.5 truncate text-[12px] text-muted">
          HTTP, SSE, or stdio server in settings.json
        </p>
      </div>
    </button>
  );

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        <span className="truncate text-[13px] font-medium text-muted">
          {agentName}&apos;s connectors
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex min-h-full w-full max-w-[880px] flex-col gap-6 px-6 pb-12 pt-6">
          <p className="text-[13px] leading-relaxed text-muted">
            Connectors give {agentName} extra tools, like voice, your calendar or your own apps. They
            use MCP, the same standard Claude uses. {agentName} asks before using one unless you allow
            it.
          </p>

          {connectState.status === "waiting" && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent-subtle px-4 py-3"
            >
              <div className="flex items-center gap-2.5 text-sm text-ink-900">
                <Spinner className="h-4 w-4 text-accent" />
                <span>
                  Finishing the connection with{" "}
                  <strong className="font-semibold">{waitingDisplayName}</strong>…
                </span>
              </div>
              <button
                type="button"
                onClick={cancelComposioConnect}
                className="button-secondary shrink-0 px-3 py-1 text-xs"
              >
                Cancel
              </button>
            </div>
          )}

          {connectState.status === "done" && (
            <div
              role="status"
              className="rounded-xl border border-success/30 bg-success-light px-4 py-3 text-sm text-ink-900"
            >
              Updated{" "}
              <strong className="font-semibold">
                {resolveDisplayName(connectState.toolkitSlug)}
              </strong>
              .{" "}
              {connectState.restartRequired
                ? "Restart the Alice server if an active conversation needs to reload MCP tools."
                : "Ready to use."}
            </div>
          )}

          {connectState.status === "error" && (
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-light px-4 py-3 text-sm text-error"
            >
              {connectState.error}
            </div>
          )}

          {/* Section 1: Your connectors */}
          <section className="grid gap-3">
            <div>
              <button
                type="button"
                disabled={!agentId || connectorsLoading}
                onClick={() => void refreshConnectors()}
                className="inline-flex items-center gap-2 rounded-[12px] border border-border bg-transparent px-[14px] py-1.5 text-[13px] font-medium text-ink-800 transition-colors hover:bg-ink-900/5 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {connectorsLoading && <Spinner className="h-3.5 w-3.5" />}
                <span>Refresh connectors</span>
              </button>
            </div>

            <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
              <h2 className="text-[15px] font-semibold text-ink-900">Your connectors</h2>
              <div className="flex flex-col items-end gap-1 text-right">
                <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] font-medium text-ink-800">
                  <input
                    type="checkbox"
                    checked={masterOn}
                    disabled={
                      !agentId ||
                      masterBusy ||
                      (!hasComposioKey && !masterOn) ||
                      (activeAccounts.length === 0 && !masterOn)
                    }
                    onChange={() => void setComposioMasterEnabled(!masterOn)}
                    className="h-4 w-4 rounded border-border accent-accent"
                  />
                  <span>All connectors on for {agentName}</span>
                </label>
                <span className="text-[12px] text-muted">
                  Composio connectors: choose tools individually.
                </span>
              </div>
            </div>

            {connectorsError && (
              <p className="text-xs text-error" role="alert">
                {connectorsError}
              </p>
            )}

            {!hasComposioKey && customServers.length === 0 ? (
              <div className="flex items-center justify-between gap-3 rounded-[12px] border border-border px-3.5 py-3">
                <span className="text-sm text-muted">
                  Composio is not configured. Add a project API key in Settings to connect your
                  apps.
                </span>
                <button
                  type="button"
                  onClick={() => openSettings("connection")}
                  className="button-secondary shrink-0 px-3 py-1 text-xs"
                >
                  Settings
                </button>
              </div>
            ) : activeAccounts.length === 0 && customServers.length === 0 ? (
              <p className="rounded-[12px] border border-border px-3.5 py-3 text-sm text-muted">
                No active connections yet. Connect one from Browse connectors below.
              </p>
            ) : (
              <div className="grid gap-2.5">
                {activeAccounts.map((account) => {
                  const info = toolkitBySlug.get(account.toolkitSlug);
                  const displayName = info?.name ?? account.toolkitSlug;
                  const rowKey = `composio:${account.toolkitSlug}`;
                  const isExpanded = Boolean(expandedRows[rowKey]);
                  const busy = agentId
                    ? Boolean(toggleBusyMap[`${agentId}:${account.toolkitSlug}`])
                    : false;
                  const rowChecked =
                    masterOn &&
                    !sessionUnreadable &&
                    (effectiveEnabledList === null
                      ? true
                      : effectiveEnabledList.includes(account.toolkitSlug));

                  return (
                    <div
                      key={rowKey}
                      className="rounded-[12px] border border-border bg-surface transition-colors"
                    >
                      <div className="flex h-[66px] items-center justify-between gap-3 px-3">
                        <button
                          type="button"
                          onClick={() => toggleRowExpanded(rowKey)}
                          aria-expanded={isExpanded}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <ToolkitTile name={displayName} logo={info?.logo} />
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="truncate text-[14px] font-semibold text-ink-900">
                              {displayName}
                            </span>
                            <span className="rounded-md bg-surface-tertiary px-2 py-0.5 text-[11px] font-medium text-muted">
                              Composio
                            </span>
                            <span className="rounded-md bg-success-light px-2 py-0.5 text-[11px] font-medium text-success">
                              Signed in
                            </span>
                            {(account.accountCount ?? 1) > 1 && (
                              <span className="text-[11px] text-muted">
                                {account.accountCount} accounts
                              </span>
                            )}
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-3">
                          <button
                            type="button"
                            onClick={() => toggleRowExpanded(rowKey)}
                            aria-label={isExpanded ? `Collapse ${displayName}` : `Expand ${displayName}`}
                            className="rounded p-1 text-muted hover:text-ink-800"
                          >
                            {isExpanded ? (
                              <ChevronDownIcon className="h-4 w-4" />
                            ) : (
                              <ChevronRightIcon className="h-4 w-4" />
                            )}
                          </button>
                          <label className="inline-flex cursor-pointer items-center gap-2 text-[13px] text-ink-800">
                            <input
                              type="checkbox"
                              checked={rowChecked}
                              disabled={!agentId || busy || masterBusy || sessionUnreadable}
                              onChange={() =>
                                void toggleComposioToolkit(account.toolkitSlug, !rowChecked)
                              }
                              className="h-4 w-4 rounded border-border accent-accent"
                            />
                            <span className="whitespace-nowrap">On for {agentName}</span>
                          </label>
                        </div>
                      </div>

                      {sessionUnreadable && (
                        <div className="flex items-center justify-between gap-2 border-t border-border/60 px-3 py-2 text-xs text-warning">
                          <span>Cannot confirm whether this toolkit is on.</span>
                          <button
                            type="button"
                            onClick={() => void refreshComposioSessionState()}
                            className="font-medium underline hover:no-underline"
                          >
                            Retry
                          </button>
                        </div>
                      )}

                      {isExpanded && (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-3 py-2.5 text-xs text-muted">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div>
                              {info && info.tools_count > 0
                                ? `${info.tools_count} tools exposed via Composio Tool Router`
                                : "Exposed via Composio Tool Router session"}
                              {!masterOn ? " · Master switch is off" : ""}
                            </div>
                            {info?.description && (
                              <p className="truncate text-muted">{info.description}</p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={!agentId || connectState.status === "waiting"}
                            onClick={() => void connectComposioToolkit(account.toolkitSlug, info)}
                            className="button-secondary shrink-0 px-2.5 py-1 text-xs"
                          >
                            Reconnect
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {customServers.map((server) => {
                  const rowKey = `custom:${server.name}`;
                  const isExpanded = Boolean(expandedRows[rowKey]);
                  const endpointLabel =
                    server.transport === "stdio"
                      ? `${server.command} ${server.args.join(" ")}`.trim()
                      : server.url;

                  return (
                    <div
                      key={rowKey}
                      className="rounded-[12px] border border-border bg-surface transition-colors"
                    >
                      <div className="flex h-[66px] items-center justify-between gap-3 px-3">
                        <button
                          type="button"
                          onClick={() => toggleRowExpanded(rowKey)}
                          aria-expanded={isExpanded}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <ToolkitTile name={server.name} />
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="truncate text-[14px] font-semibold text-ink-900">
                              {server.name}
                            </span>
                            <span className="rounded-md bg-surface-tertiary px-2 py-0.5 text-[11px] font-medium text-muted">
                              Custom
                            </span>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-3">
                          <button
                            type="button"
                            onClick={() => toggleRowExpanded(rowKey)}
                            aria-label={isExpanded ? `Collapse ${server.name}` : `Expand ${server.name}`}
                            className="rounded p-1 text-muted hover:text-ink-800"
                          >
                            {isExpanded ? (
                              <ChevronDownIcon className="h-4 w-4" />
                            ) : (
                              <ChevronRightIcon className="h-4 w-4" />
                            )}
                          </button>
                          <label
                            title="Configured in Alice server settings.json"
                            className="inline-flex items-center gap-2 text-[13px] text-ink-800"
                          >
                            <input
                              type="checkbox"
                              checked
                              disabled
                              readOnly
                              className="h-4 w-4 rounded border-border accent-accent"
                            />
                            <span className="whitespace-nowrap">On for {agentName}</span>
                          </label>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-border/60 px-3 py-2.5 text-xs text-muted">
                          <span className="uppercase">{server.transport}</span>:{" "}
                          <span className="font-mono">{endpointLabel}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {expiredAccounts.length > 0 && (
              <div className="grid gap-1.5 rounded-[12px] border border-border/70 bg-surface-secondary px-3.5 py-2.5">
                {expiredAccounts.map((expired) => {
                  const displayName = resolveDisplayName(expired.toolkitSlug);
                  const toolkitInfo = toolkitBySlug.get(expired.toolkitSlug);
                  return (
                    <div
                      key={`expired:${expired.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <input
                          type="checkbox"
                          checked={false}
                          disabled
                          readOnly
                          aria-label={`${displayName} expired`}
                          className="h-3.5 w-3.5 rounded border-border"
                        />
                        <span className="font-medium text-ink-800">{displayName}</span>
                        <span className="text-muted">Authorization expired. Reconnect to use it.</span>
                      </div>
                      <button
                        type="button"
                        disabled={!agentId || connectState.status === "waiting"}
                        onClick={() =>
                          void connectComposioToolkit(expired.toolkitSlug, toolkitInfo)
                        }
                        className="font-medium text-accent hover:underline disabled:opacity-50"
                      >
                        Reconnect
                      </button>
                    </div>
                  );
                })}
              </div>
            )}

            {snapshot && (snapshot.mcp_servers.length > 0 || mcpToolCount > 0) && (
              <div className="grid gap-2 border-t border-border pt-3">
                <div className="text-[12px] font-medium uppercase tracking-wider text-muted">
                  Reported by Alice server for this conversation
                </div>
                {snapshot.mcp_servers.map((server) => {
                  const ready = isConnectorReady(server.status);
                  return (
                    <div
                      key={server.name}
                      className="flex items-center justify-between gap-3 rounded-[12px] border border-border px-3.5 py-2"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${ready ? "bg-success" : "bg-error"}`}
                          aria-hidden="true"
                        />
                        <span className="truncate text-sm font-medium text-ink-900">
                          {server.name}
                        </span>
                      </div>
                      <span className="shrink-0 text-xs text-muted">
                        {server.status || "unknown"}
                      </span>
                    </div>
                  );
                })}
                {mcpToolCount > 0 && (
                  <div className="grid gap-2 pt-1">
                    <div className="text-xs text-muted">Tools from connectors ({mcpToolCount})</div>
                    {toolGroups.map((group) => (
                      <div
                        key={group.server}
                        className="rounded-xl border border-border bg-surface-secondary p-3"
                      >
                        <div className="mb-1 text-xs font-medium text-ink-700">{group.server}</div>
                        <div className="text-xs text-muted">
                          {group.tools.map((t) => t.label).join(", ")}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Section 2: Browse connectors */}
          <section className="grid gap-4 border-t border-border pt-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[15px] font-semibold text-ink-900">Browse connectors</h2>
              {hasComposioKey && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadComposioToolkits({ search: searchInput, append: false });
                  }}
                >
                  <input
                    type="search"
                    value={searchInput}
                    onChange={(e) => setSearchInput(e.target.value)}
                    placeholder="Search connectors"
                    aria-label="Search connectors"
                    className="w-60 rounded-full border border-border bg-surface-secondary px-4 py-1.5 text-[13px] text-ink-900 placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </form>
              )}
            </div>

            {!hasComposioKey ? (
              <div className="grid gap-3">
                <p className="text-sm text-muted">
                  Configure a Composio project API key in Settings to browse the catalog, or add a
                  custom MCP server manually.
                </p>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
                  {addCustomCard}
                </div>
              </div>
            ) : (
              <>
                {toolkitsError && (
                  <p className="text-sm text-error" role="alert">
                    {toolkitsError}
                  </p>
                )}

                {toolkitsLoading && toolkits.length === 0 ? (
                  <div className="flex items-center justify-center py-8">
                    <Spinner className="h-5 w-5 text-muted" />
                  </div>
                ) : categorizedToolkits.length === 0 ? (
                  <div className="grid gap-3">
                    <p className="text-sm text-muted">No connectors matched your search.</p>
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
                      {addCustomCard}
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-5">
                    {categorizedToolkits.map((group, groupIndex) => {
                      const isCatExpanded = Boolean(expandedCategories[group.category]);
                      const visibleItems = isCatExpanded
                        ? group.items
                        : group.items.slice(0, CATEGORY_CARD_LIMIT);
                      const hasHidden = group.items.length > CATEGORY_CARD_LIMIT && !isCatExpanded;
                      const isLastGroup = groupIndex === categorizedToolkits.length - 1;

                      return (
                        <div key={group.category} className="grid gap-2.5">
                          <h3 className="text-[12px] font-medium uppercase tracking-wider text-muted">
                            {group.category}
                          </h3>
                          <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
                            {visibleItems.map((toolkit) => {
                              const unavailable =
                                toolkit.auth_schemes.length === 0 && !toolkit.no_auth;
                              const isWaiting =
                                connectState.status === "waiting" &&
                                connectState.toolkitSlug === toolkit.slug;
                              const isAdded = activeBySlug.has(toolkit.slug);
                              const isExpired = !isAdded && expiredBySlug.has(toolkit.slug);
                              const subtitle = isExpired
                                ? "Authorization expired. Reconnect to use it."
                                : toolkit.description;

                              return (
                                <button
                                  key={toolkit.slug}
                                  type="button"
                                  disabled={
                                    unavailable || !agentId || connectState.status === "waiting"
                                  }
                                  onClick={() => void connectComposioToolkit(toolkit.slug, toolkit)}
                                  className={`flex items-center gap-3 rounded-xl border border-border px-3.5 py-3 text-left transition-colors hover:bg-surface-secondary disabled:cursor-not-allowed ${
                                    unavailable ? "opacity-50" : ""
                                  }`}
                                >
                                  <ToolkitTile name={toolkit.name} logo={toolkit.logo} />
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2">
                                      <span className="truncate text-[14px] font-semibold text-ink-900">
                                        {toolkit.name}
                                      </span>
                                      {isWaiting ? (
                                        <span className="shrink-0 rounded-md bg-accent-subtle px-1.5 py-0.5 text-[11px] font-medium text-accent">
                                          Connecting…
                                        </span>
                                      ) : isAdded ? (
                                        <span className="shrink-0 rounded-md bg-success-light px-1.5 py-0.5 text-[11px] font-medium text-success">
                                          Added
                                        </span>
                                      ) : toolkit.no_auth ? (
                                        <span className="shrink-0 rounded-md bg-surface-tertiary px-1.5 py-0.5 text-[11px] font-medium text-muted">
                                          No account
                                        </span>
                                      ) : null}
                                    </div>
                                    {subtitle && (
                                      <p className="mt-0.5 truncate text-[12px] text-muted">
                                        {subtitle}
                                      </p>
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                            {isLastGroup && !hasHidden && addCustomCard}
                          </div>
                          {hasHidden && (
                            <div className="flex items-center justify-between">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedCategories((prev) => ({
                                    ...prev,
                                    [group.category]: true,
                                  }))
                                }
                                className="text-xs font-medium text-muted hover:text-ink-900 hover:underline"
                              >
                                Show more ({group.items.length - CATEGORY_CARD_LIMIT})
                              </button>
                            </div>
                          )}
                          {isLastGroup && hasHidden && (
                            <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5 pt-1">
                              {addCustomCard}
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {nextCursor && (
                      <div className="flex items-center justify-between pt-1">
                        <span className="text-xs text-muted">
                          Showing {toolkits.length}
                          {totalItems > 0 ? ` of ${totalItems}` : ""}
                        </span>
                        <button
                          type="button"
                          disabled={toolkitsLoading}
                          onClick={() => void loadComposioToolkits({ append: true })}
                          className="button-secondary px-4 py-1.5 text-xs"
                        >
                          {toolkitsLoading ? "Loading…" : "Load more"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {customOpen && (
              <CustomMcpForm
                onSubmit={addCustomMcpServer}
                onCancel={() => setCustomOpen(false)}
              />
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
