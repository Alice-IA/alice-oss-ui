import { useEffect, useLayoutEffect, useRef, useState } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { folderName, shortPath } from "../lib/format";
import {
  CONTEXT_WINDOW_UNKNOWN_TITLE,
  contextGaugeMetrics,
  shouldShowContextGauge,
} from "../lib/rows";
import { NEW_CHAT, resolveContextWindow, selectCwd, selectEffectiveEnvironment, selectModel, supportedEffortsFor, targetKeyFor, useAppStore } from "../store";
import type { PermissionMode } from "../types";
import { EnvironmentPicker } from "./EnvironmentPicker";
import { ModelPicker } from "./ModelPicker";
import { ArrowUpIcon, CheckIcon, CloseIcon, FileIcon, FolderIcon, PlusIcon, ShieldIcon, Spinner, StopIcon } from "./icons";

const MAX_HEIGHT = 240;
// A stable reference: a selector must not return a fresh array on every call.
const NO_FOLDERS: string[] = [];

const PERMISSION_MODES: Array<{ mode: PermissionMode; label: string; detail: string }> = [
  { mode: "standard", label: "Ask first", detail: "Asks before running commands or editing files" },
  { mode: "acceptEdits", label: "Accept edits", detail: "Edits files freely, asks before commands" },
  { mode: "unrestricted", label: "YOLO", detail: "Runs everything without asking" },
];

const menuContent =
  "z-50 min-w-[240px] rounded-xl border border-border bg-surface p-1 shadow-elevated";
const menuItem =
  "flex cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-sm text-ink-800 outline-none data-[highlighted]:bg-surface-tertiary";
const plainControlButton =
  "inline-flex h-7 min-w-0 items-center gap-1.5 rounded-lg px-1.5 text-xs text-muted transition-colors hover:text-ink-900 outline-none disabled:cursor-not-allowed disabled:opacity-50";

function FolderMenu({ cwd }: { cwd: string }) {
  // Hooks must run before ANY conditional return — the environment pick
  // changes between renders, and an early return would change the hook
  // count and crash the tree ("Rendered fewer hooks than expected").
  const effectiveEnv = useAppStore(selectEffectiveEnvironment);
  const recentCwds = useAppStore((state) => state.settings?.recentCwds ?? NO_FOLDERS);
  const setCwd = useAppStore((state) => state.setCwd);
  const pickCwd = useAppStore((state) => state.pickCwd);
  const setEnvCwd = useAppStore((state) => state.setEnvCwd);

  const [browsing, setBrowsing] = useState(false);
  const activeId = useAppStore((state) => state.activeId);
  const envOverride = useAppStore((state) =>
    activeId ? state.envOverrides[activeId] : state.envOverrides[NEW_CHAT],
  );


  // Per-target folder: remembered pick, else the target's discovered default.
  // The label mirrors what the session will actually use.
  const targetDeviceId =
    envOverride && typeof envOverride === "object" && "deviceId" in envOverride
      ? envOverride.deviceId
      : null;
  const targetKey = useAppStore(targetKeyFor);
  const [targetFolder, setTargetFolder] = useState<string | null>(null);
  const [folderResolving, setFolderResolving] = useState(false);
  useEffect(() => {
    if (effectiveEnv !== "sandbox" && effectiveEnv !== "remote") return;
    // Retry timers die with the effect (navigation unmount) — no zombie retries.
    const pendingTimers: ReturnType<typeof setTimeout>[] = [];
    const originalSetTimeout = setTimeout;
    const scopedSetTimeout = ((fn: () => void, ms?: number) => {
      const id = originalSetTimeout(fn, ms);
      pendingTimers.push(id);
      return id;
    }) as typeof setTimeout;
    // Target changed: clear immediately — never show the previous target's
    // folder while this one resolves. Deferred to a microtask: the reset is
    // not render-critical (a chip label mid-resolution), and calling setState
    // synchronously in the effect body cascades renders (react-hooks/set-state-in-effect).
    void Promise.resolve().then(() => {
      setTargetFolder(null);
      setFolderResolving(true);
    });
    // 10s timeout: a websocket to a dead lease can hang the chain forever,
    // freezing the chip at "Remote". Losing the race = retry next open.
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000));
    const resolvedRef = { done: false };
    try {
    // The FIRST bridge call is guarded too: every layer of this chain has
    // produced 'reading catch' at one time or another — nothing gets to
    // throw uncaught, and nothing gets to be undefined-then-chained.
    const rememberedP = window.bridge.getTargetFolder({ targetKey });
    void Promise.race([
      Promise.resolve(rememberedP)
        .then((remembered) => {
          if (remembered) {
            resolvedRef.done = true;
            setTargetFolder(remembered);
            return;
          }
          // No remembered pick: discover the target's own default. In
          // remote-env mode the default target IS this machine's registration —
          // null would fall to the sandbox transport (credit-walled).
          // Guarded like the retry: HMR/module-reload can hand back a torn
          // bridge binding (undefined) — treat as failure, not a crash, and
          // let the retry loop carry it.
          const pendingPrimary = window.bridge.getDefaultDirectory({
            selector: targetDeviceId
              ? { deviceId: targetDeviceId }
              : effectiveEnv === "remote"
                ? "remote-default"
                : null,
          });
          if (!pendingPrimary || typeof pendingPrimary.then !== "function") {
            console.warn("[chip] discovery bridge unavailable (module reload?)");
            setTargetFolder(null);
            return;
          }
          return pendingPrimary
            .then((def) => {
              setTargetFolder(def);
            })
            .catch((error) => {
              console.warn("[chip] discovery failed:", String(error).slice(0, 200));
              setTargetFolder(null);
            });
        })
        .catch((error) => {
          console.warn("[chip] folder-chain failed:", String(error).slice(0, 200));
          setTargetFolder(null);
        }),
      timeout,
    ]).finally(() => {
      setFolderResolving(false);
      // Boot-race self-heal: 'registration not up yet' fails once at startup
      // and without a retry the chip stays 'Remote' forever. Retry with
      // backoff until a folder resolves (bounded: 5 tries, 2s→16s).
      // resolvedRef guards against the stale-closure targetFolder check.
      {
        let attempt = 0;
        const retry = () => {
          attempt += 1;
          if (attempt > 5 || resolvedRef.done) return;
          scopedSetTimeout(() => {
            // Whole retry body guarded: a synchronous throw anywhere in the
            // chain (bridge gone mid-navigation, etc.) must not kill the loop.
            try {
              const pending = window.bridge.getDefaultDirectory({
                selector: targetDeviceId
                  ? { deviceId: targetDeviceId }
                  : effectiveEnv === "remote"
                    ? "remote-default"
                    : null,
              });
              if (pending && typeof pending.then === "function") {
                void pending
                  .then((def) => {
                    if (def) {
                      resolvedRef.done = true;
                      setTargetFolder(def);
                    } else retry();
                  })
                  .catch(() => retry());
              } else {
                retry();
              }
            } catch {
              retry();
            }
          }, Math.min(2000 * 2 ** (attempt - 1), 16000));
        };
        retry();
      }
    });
    } catch (fatal) {
      console.warn("[chip] discovery chain crashed:", String(fatal).slice(0, 200));
      void Promise.resolve().then(() => setFolderResolving(false));
    }
    return () => {
      for (const id of pendingTimers) clearTimeout(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveEnv, targetKey]);

  // Resolve the browse target: explicit pick → computer/sandbox.
  const selector =
    effectiveEnv === "sandbox"
      ? null
      : (() => {
          if (!envOverride || typeof envOverride !== "object" || !("deviceId" in envOverride)) {
            return null;
          }
          return envOverride;
        })();

  if (effectiveEnv === "sandbox" || effectiveEnv === "remote") {
    return (
      <>
        <button
          type="button"
          className={plainControlButton}
          aria-label="Working folder"
          title={
            targetFolder
              ? `Working folder: ${shortPath(targetFolder)}`
              : effectiveEnv === "sandbox"
                ? "Browse the cloud sandbox filesystem (one quick turn per folder)"
                : "Browse the remote computer's filesystem (one quick turn per folder)"
          }
          onClick={() => setBrowsing(true)}
        >
          <FolderIcon className="h-4 w-4 shrink-0" />
          {folderResolving && !targetFolder ? (
            <Spinner className="h-3 w-3 shrink-0" />
          ) : targetFolder ? (
            <span className="max-w-36 truncate">{folderName(targetFolder) || shortPath(targetFolder)}</span>
          ) : null}
        </button>
        {browsing && (
          <RemoteBrowseDialog
            selector={selector}
            startPath={cwd}
            onChoose={(path) => {
              // Per-environment folder: switching targets never leaks this
              // path into another environment's session.
              setEnvCwd(path);
              setTargetFolder(path);
              void window.bridge
                .setTargetFolder({ targetKey, folder: path })
                .catch(() => undefined);
              setBrowsing(false);
            }}
            onClose={() => setBrowsing(false)}
          />
        )}
      </>
    );
  }
  void cwd;
  const others = recentCwds.filter((path) => path !== cwd);

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className={plainControlButton} title={`Working folder: ${cwd}`}>
        <FolderIcon className="h-4 w-4 shrink-0" />
        <span className="max-w-36 truncate">{folderName(cwd) || "Choose folder"}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={menuContent} side="top" align="start" sideOffset={8}>
          <DropdownMenu.Label className="px-3 pb-1 pt-2 text-xs text-muted">
            The agent works in this folder
          </DropdownMenu.Label>
          <DropdownMenu.Item className={menuItem} disabled>
            <CheckIcon className="h-4 w-4 shrink-0 text-accent" />
            <span className="truncate font-mono text-xs">{shortPath(cwd)}</span>
          </DropdownMenu.Item>
          {others.map((path) => (
            <DropdownMenu.Item key={path} className={menuItem} onSelect={() => setCwd(path)}>
              <span className="w-4 shrink-0" />
              <span className="truncate font-mono text-xs" title={path}>
                {shortPath(path)}
              </span>
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="my-1 h-px bg-border" />
          <DropdownMenu.Item className={menuItem} onSelect={() => void pickCwd()}>
            <FolderIcon className="h-4 w-4 shrink-0 text-muted" />
            Choose folder...
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

const EFFORT_TIERS: Array<{
  effort: "none" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
  label: string;
  detail: string;
}> = [
  { effort: "none", label: "None", detail: "No reasoning — direct answers" },
  { effort: "minimal", label: "Minimal", detail: "Brief thinking, fastest" },
  { effort: "low", label: "Low", detail: "Light reasoning" },
  { effort: "medium", label: "Medium", detail: "Balanced reasoning" },
  { effort: "high", label: "High", detail: "Deep reasoning" },
  { effort: "xhigh", label: "X-high", detail: "Extended reasoning" },
  { effort: "max", label: "Max", detail: "Maximum reasoning — slowest" },
];


/** Grey bar above the prompt input: N monitors on this conversation;
 *  click expands to descriptions. Polls 15s while visible. */
function MonitorBar() {
  const activeId = useAppStore((state) => state.activeId);
  const [monitors, setMonitors] = useState<
    Array<{ id: string; description: string | null; status: string | null; kind: string | null }>
  >([]);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!activeId) {
      // Reset deferred off the effect body (set-state-in-effect): the empty
      // list is the fallback display, not render-critical.
      void Promise.resolve().then(() => setMonitors([]));
      return;
    }
    let cancelled = false;
    const poll = () => {
      window.bridge
        .listMonitors({ conversationId: activeId })
        .then((all) => {
          if (cancelled) return;
          // ACTIVE only and ignore the no-cloud-key / unavailable marker.
          setMonitors(
            all.filter(
              (m) =>
                m.id !== "no-cloud-key" &&
                m.status !== "unavailable" &&
                (m.status === "running" || m.status === "paused"),
            ),
          );
        })
        .catch(() => {
          if (!cancelled) setMonitors([]);
        });
    };
    poll();
    const timer = setInterval(poll, 15_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [activeId]);

  if (!activeId || monitors.length === 0) return null;

  return (
    <div className="mx-2 mb-1.5 rounded-lg border border-border bg-surface-tertiary px-3 py-1.5 text-xs text-muted">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center gap-1.5 text-left"
      >
        <span className="font-medium">{monitors.length} monitor{monitors.length === 1 ? "" : "s"}</span>
        <span className="text-muted-light">
          {monitors.filter((m) => m.status === "running").length} running
        </span>
        <span className="ml-auto text-muted-light">{expanded ? "Hide" : "Show"}</span>
      </button>
      {expanded && (
        <ul className="mt-1.5 space-y-1 border-t border-border pt-1.5">
          {monitors.map((m) => (
            <li key={m.id} className="flex items-baseline gap-2">
              <span
                className={
                  m.status === "running" ? "text-accent" : m.status === "failed" ? "text-error" : "text-muted"
                }
              >
                {m.status ?? "unknown"}
              </span>
              <span className="min-w-0 flex-1 truncate" title={m.description ?? ""}>
                {m.description ?? m.id}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function EffortSection() {
  const defaultEffortRaw = useAppStore((state) => {
    const activeId2 = state.activeId;
    const handle =
      (activeId2
        ? state.modelOverrides[activeId2] ??
          state.conversations.find((item) => item.id === activeId2)?.model
        : state.modelOverrides[NEW_CHAT]) ??
      state.agents.find((a) => a.id === state.agentId)?.model ??
      null;
    const row = state.models.find((m) => m.handle === handle);
    return row?.defaultEffort ?? null;
  });
  const defaultEffortLabel = defaultEffortRaw ?? "";
  const activeId = useAppStore((state) => state.activeId);
  const models = useAppStore((state) => state.models);
  const modelHandle = useAppStore((state) =>
    activeId
      ? state.modelOverrides[activeId] ??
        state.conversations.find((item) => item.id === activeId)?.model
      : state.modelOverrides[NEW_CHAT],
  );
  const effort = useAppStore((state) =>
    activeId ? state.effortOverrides[activeId] : state.effortOverrides[NEW_CHAT],
  );
  const setEffort = useAppStore((state) => state.setEffort);
  const tiers = EFFORT_TIERS.filter((tier) => supportedEffortsFor(modelHandle, models).includes(tier.effort));

  return (
    <div className="px-2 py-1">
      <div className="mb-1 text-[10px] font-medium uppercase tracking-wider text-muted">
        Thinking effort
      </div>
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          onClick={() => setEffort(null)}
          title={defaultEffortLabel ? `Model default (${defaultEffortLabel})` : "Model default"}
          className={`rounded-md px-2 py-0.5 text-[11px] transition-colors ${effort === undefined ? "bg-accent text-brand-content font-medium" : "bg-surface-tertiary text-muted hover:text-ink-900"}`}
        >
          Auto{defaultEffortLabel ? ` (${defaultEffortLabel})` : ""}
        </button>
        {tiers.map((tier) => (
          <button
            key={tier.effort}
            type="button"
            onClick={() => setEffort(tier.effort)}
            title={tier.detail}
            className={`rounded-md px-2 py-0.5 text-[11px] transition-colors ${effort === tier.effort ? "bg-accent text-brand-content font-medium" : "bg-surface-tertiary text-muted hover:text-ink-900"}`}
          >
            {tier.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function PermissionMenu() {
  const current = useAppStore((state) => state.settings?.permissionMode ?? "standard");
  const saveSettings = useAppStore((state) => state.saveSettings);
  const label = PERMISSION_MODES.find((item) => item.mode === current)?.label ?? current;

  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-1.5 text-xs transition-colors outline-none ${current === "unrestricted" ? "text-warning hover:opacity-85" : "text-muted hover:text-ink-900"}`}
        title="What the agent may do without asking"
      >
        <ShieldIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content className={menuContent} side="top" align="end" sideOffset={8}>
          {PERMISSION_MODES.map((item) => (
            <DropdownMenu.Item
              key={item.mode}
              className={menuItem}
              onSelect={() => void saveSettings({ permissionMode: item.mode })}
            >
              <span className="w-4 shrink-0">
                {item.mode === current && <CheckIcon className="h-4 w-4 text-accent" />}
              </span>
              <span>
                <span className="block">{item.label}</span>
                <span className="block text-xs text-muted">{item.detail}</span>
              </span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  }
  if (tokens >= 1_000) {
    return `${(tokens / 1_000).toFixed(tokens >= 100_000 ? 0 : 1).replace(/\.0$/, "")}k`;
  }
  return String(tokens);
}

function ContextGauge({
  tokens,
  window: limit,
  promptTokens,
  completionTokens,
}: {
  tokens: number;
  window: number | null;
  promptTokens: number | null;
  completionTokens: number | null;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const { ratio, percent, barWidthPercent } = contextGaugeMetrics(tokens, limit);
  const r = 5.5;
  const c = 2 * Math.PI * r;
  const dash = ratio !== null ? c * ratio : 0;
  const summary =
    ratio !== null && percent !== null && limit !== null
      ? `${tokens.toLocaleString()} of ${limit.toLocaleString()} tokens (${percent}%)`
      : `${tokens.toLocaleString()} tokens used — ${CONTEXT_WINDOW_UNKNOWN_TITLE}`;
  const triggerTitle =
    ratio !== null && percent !== null && limit !== null
      ? summary
      : `${tokens.toLocaleString()} tokens used. ${CONTEXT_WINDOW_UNKNOWN_TITLE}`;
  const hasReplyCounts = promptTokens !== null || completionTokens !== null;
  const replyParts: string[] = [];
  if (promptTokens !== null) replyParts.push(`${formatTokens(promptTokens)} read`);
  if (completionTokens !== null) replyParts.push(`${formatTokens(completionTokens)} written`);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-lg px-1.5 text-xs text-muted tabular-nums transition-colors hover:text-ink-900 outline-none"
        title={triggerTitle}
      >
        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 -rotate-90" aria-hidden="true">
          <circle
            cx="8"
            cy="8"
            r={r}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            opacity={ratio === null ? 0.35 : 0.22}
          />
          {ratio !== null && dash > 0 && (
            <circle
              cx="8"
              cy="8"
              r={r}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth="2"
              strokeLinecap="round"
              strokeDasharray={`${dash} ${c}`}
            />
          )}
        </svg>
        <span>{percent !== null ? `${percent}%` : formatTokens(tokens)}</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Context usage"
          className="absolute bottom-full right-0 z-50 mb-2 w-72 rounded-xl border border-border bg-surface-secondary p-3.5 shadow-elevated"
        >
          <div className="text-sm font-semibold text-ink-900">Context</div>
          <div
            className="mt-2 h-1.5 w-full overflow-hidden rounded-full border border-border/60 bg-surface-tertiary"
            title={ratio === null ? CONTEXT_WINDOW_UNKNOWN_TITLE : summary}
          >
            {ratio !== null && (
              <div
                className="h-full rounded-full transition-[width]"
                style={{ width: `${barWidthPercent}%`, backgroundColor: "var(--color-accent)" }}
              />
            )}
          </div>
          <div className="mt-2 text-xs text-ink-800 tabular-nums">{summary}</div>
          {hasReplyCounts && (
            <div className="mt-1 text-xs text-muted tabular-nums">
              Last reply: {replyParts.join(", ")}
            </div>
          )}
          <p className="mt-2.5 text-xs leading-relaxed text-muted">
            When it fills up, older messages are summarised to make room.
          </p>
        </div>
      )}
    </div>
  );
}

export function Composer({ disabled }: { disabled: boolean }) {
  const pickImages = useAppStore((state) => state.pickImages);
  const pasteImages = useAppStore((state) => state.pasteImages);
  const removeAttachment = useAppStore((state) => state.removeAttachment);
  const removeFile = useAppStore((state) => state.removeFile);
  const stagedAttachments = useAppStore((state) => state.stagedAttachments);
  const stagedFiles = useAppStore((state) => state.stagedFiles);
  const activeId = useAppStore((state) => state.activeId);
  const activeAgent = useAppStore(
    (state) => state.agents.find((agent) => agent.id === state.agentId) ?? null,
  );
  const agentName = activeAgent?.name ?? null;
  const usage = useAppStore((state) => (activeId ? state.conversationUsage[activeId] ?? null : null));
  const showContextGauge = useAppStore((state) => state.generalPreferences.showContextGauge);
  const contextTokens = usage?.contextTokens ?? null;
  const key = activeId ?? NEW_CHAT;
  const draft = useAppStore((state) => state.drafts[key] ?? "");
  const running = useAppStore((state) =>
    activeId ? (state.chats[activeId]?.running ?? false) : state.pendingFirstMessage !== null,
  );
  const cwd = useAppStore((state) => selectCwd(state, key));
  const model = useAppStore((state) => selectModel(state, key));
  const models = useAppStore((state) => state.models);
  const modelWindow = models.find((item) => item.handle === model)?.contextWindow ?? null;
  const contextWindow = resolveContextWindow(activeAgent?.contextWindow, modelWindow);
  const setDraft = useAppStore((state) => state.setDraft);
  const setModel = useAppStore((state) => state.setModel);
  const send = useAppStore((state) => state.send);
  const stop = useAppStore((state) => state.stop);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, MAX_HEIGHT)}px`;
    input.style.overflowY = input.scrollHeight > MAX_HEIGHT ? "auto" : "hidden";
  }, [draft]);

  useEffect(() => {
    if (!disabled) inputRef.current?.focus();
  }, [key, disabled]);

  // Queueing: mid-run sends on an EXISTING conversation multiplex onto the
  // live session (server-side queue) — the composer must not block them.
  // First-message chats stay single-flight (pendingFirstMessage gate in send).
  const isExistingChat = activeId !== null;
  const canSend =
    !disabled &&
    (draft.trim().length > 0 || stagedAttachments.length > 0 || stagedFiles.length > 0) &&
    (isExistingChat || !running);

  return (
    <div className="mx-auto w-full max-w-3xl px-6 pb-5">
      <div className="rounded-2xl border border-border bg-surface shadow-card transition-colors focus-within:border-border-hover">
        {(stagedAttachments.length > 0 || stagedFiles.length > 0) && (
          <div className="flex flex-wrap gap-2 px-3 pt-3">
            {stagedAttachments.map((attachment) => (
              <span
                key={attachment.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-tertiary px-2 py-1 text-xs text-ink-800"
              >
                <img
                  src={`data:${attachment.mediaType};base64,${attachment.data}`}
                  alt={attachment.name}
                  className="h-5 w-5 shrink-0 rounded object-cover"
                />
                <span className="max-w-32 truncate">{attachment.name}</span>
                <span className="text-[11px] text-muted">{attachment.width}×{attachment.height}</span>
                <button
                  type="button"
                  onClick={() => removeAttachment(attachment.id)}
                  aria-label={`Remove ${attachment.name}`}
                  title="Remove"
                  className="ml-0.5 rounded p-0.5 text-muted transition-colors hover:text-ink-900"
                >
                  <CloseIcon className="h-3 w-3" />
                </button>
              </span>
            ))}
            {stagedFiles.map((file) => (
              <span
                key={file.id}
                title={file.path}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-surface-tertiary px-2 py-1 text-xs text-ink-800"
              >
                <FileIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
                <span className="max-w-40 truncate">{file.name}</span>
                <button
                  type="button"
                  onClick={() => removeFile(file.id)}
                  aria-label={`Remove ${file.name}`}
                  title="Remove"
                  className="ml-0.5 rounded p-0.5 text-muted transition-colors hover:text-ink-900"
                >
                  <CloseIcon className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
        <MonitorBar />
        <textarea
          ref={inputRef}
          rows={1}
          value={draft}
          disabled={disabled}
          placeholder={
            disabled
              ? "Connect to Letta to start"
              : agentName
                ? `Message ${agentName}...`
                : "Message agent..."
          }
          onChange={(event) => setDraft(event.target.value)}
          onPaste={(event) => {
            const clipboard = event.clipboardData;
            if (!clipboard) return;
            const imageFiles: File[] = [];
            for (const item of Array.from(clipboard.items)) {
              if (item.kind === "file" && item.type.startsWith("image/")) {
                const file = item.getAsFile();
                if (file) imageFiles.push(file);
              }
            }
            if (imageFiles.length === 0) {
              for (const file of Array.from(clipboard.files)) {
                if (file.type.startsWith("image/")) imageFiles.push(file);
              }
            }
            if (imageFiles.length === 0) return;
            event.preventDefault();
            void pasteImages(imageFiles);
          }}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter and IME composition insert a newline.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (canSend) void send(draft);
          }}
          className="block w-full resize-none bg-transparent px-4 pt-3.5 text-[15px] leading-relaxed text-ink-900 placeholder:text-muted focus:outline-none disabled:cursor-not-allowed"
        />
        <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1.5">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <button
              type="button"
              aria-label="Attach images or files"
              title="Attach images or files"
              onClick={() => void pickImages()}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-surface-tertiary hover:text-ink-900"
            >
              <PlusIcon className="h-4 w-4" />
            </button>
            <EnvironmentPicker />
            <FolderMenu cwd={cwd} />
            <ModelPicker
              value={model}
              models={models}
              onChange={setModel}
              className="min-w-0"
              triggerClassName={plainControlButton}
              footer={<EffortSection />}
            />
          </div>
          <div className="flex shrink-0 items-center gap-2.5">
            <PermissionMenu />
            {shouldShowContextGauge(showContextGauge, contextTokens) && (
              <ContextGauge
                tokens={contextTokens!}
                window={contextWindow}
                promptTokens={usage?.promptTokens ?? null}
                completionTokens={usage?.completionTokens ?? null}
              />
            )}
            {running && activeId ? (
              <button
                type="button"
                onClick={stop}
                aria-label="Stop"
                title="Stop"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink-900 text-surface transition-opacity hover:opacity-80"
              >
                <StopIcon className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void send(draft)}
                disabled={!canSend}
                aria-label="Send"
                title="Send (Enter)"
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-brand-content transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-30"
              >
                <ArrowUpIcon className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Remote/sandbox directory browser. Listings speak the list_in_directory
 * protocol directly over the target's transport — instant, creates nothing.
 */
function RemoteBrowseDialog({
  selector,
  startPath,
  onChoose,
  onClose,
}: {
  selector: { deviceId: string } | null;
  startPath: string | null;
  onChoose: (path: string) => void;
  onClose: () => void;
}) {
  const [path, setPath] = useState("/"); // replaced on mount by conversation cwd

  const [entries, setEntries] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [directoriesLoaded, setDirectoriesLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = (next: string) => {
    setPath(next);
    setLoading(true);
    setError(null);
    void window.bridge
      .listRemoteDirectory({ selector, path: next })
      .then((dirs) => {
        setEntries(dirs);
        setDirectoriesLoaded(true);
      })
      .catch((failure) => {
        setError(failure instanceof Error ? failure.message : String(failure));
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    // Open where the conversation already is. If that folder doesn't exist
    // on this target (e.g. a local default path on a phone), fall back to /.
    const start = startPath && startPath.startsWith("/") ? startPath : "/";
    void window.bridge
      .listRemoteDirectory({ selector, path: start })
      .then((dirs) => {
        setPath(start);
        setEntries(dirs);
        setLoading(false);
      })
      .catch(() => {
        if (start !== "/") {
          load("/");
        } else {
          setError("Could not list the target's root directory.");
          setLoading(false);
        }
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px]">
      <div className="w-[28rem] rounded-2xl border border-border bg-surface p-4 shadow-elevated">
        <div className="mb-2 flex items-center justify-between">
          <span className="font-mono text-sm text-ink-900">{path}</span>
          <button type="button" className="text-muted hover:text-ink-900" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="max-h-64 overflow-y-auto rounded-lg border border-border">
          {loading && (
            <div className="flex items-center gap-2 px-3 py-2 text-sm text-muted">
              <Spinner className="h-3 w-3" /> Listing…
            </div>
          )}
          {error && <div className="px-3 py-2 text-sm text-error">{error}</div>}
          {!loading &&
            !error &&
            entries.map((entry) => (
              <button
                key={entry}
                type="button"
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-surface-tertiary"
                onClick={() => load(path === "/" ? `/${entry}` : `${path}/${entry}`)}
              >
                📁 {entry}
              </button>
            ))}
          {!loading && !error && !directoriesLoaded && (
            <div className="px-3 py-2 text-sm text-muted">Loading…</div>
          )}
          {!loading && !error && directoriesLoaded && entries.length === 0 && (
            <div className="px-3 py-2 text-sm text-muted">No subdirectories.</div>
          )}
        </div>
        <div className="mt-3 flex items-center gap-2">
          <button
            type="button"
            className="button-secondary"
            disabled={path === "/"}
            onClick={() => load(path.split("/").slice(0, -1).join("/") || "/")}
          >
            Up
          </button>
          <span className="flex-1" />
          <button type="button" className="button-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="button-primary" onClick={() => onChoose(path)}>
            Choose this folder
          </button>
        </div>
      </div>
    </div>
  );
}
