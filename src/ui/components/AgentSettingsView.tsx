import { useEffect, useState } from "react";
import {
  CONTEXT_WINDOW_PRESETS,
  TOOLSET_OPTIONS,
  customKFromTokens,
  formatContextTokens,
  presetForContextWindow,
  tokensForPreset,
  type ContextWindowPresetId,
} from "../lib/agent-settings";
import { useAppStore } from "../store";
import type {
  AgentDetails,
  ReflectionMergeMode,
  ReflectionTriggerMode,
  ToolsetPreference,
} from "../types";
import { AgentAvatar } from "./AgentAvatar";
import { ModelPicker } from "./ModelPicker";
import { ArrowLeftIcon, Spinner } from "./icons";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function DeleteAgent({ agent }: { agent: AgentDetails }) {
  const deleteAgent = useAppStore((state) => state.deleteAgent);
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      await deleteAgent();
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  };

  if (!confirming) {
    return (
      <div className="flex items-center justify-between gap-4 rounded-xl border border-border px-3.5 py-3">
        <div>
          <div className="text-sm font-medium text-ink-900">Delete this agent</div>
          <div className="text-xs text-muted">
            Removes the agent, its memory, and all of its chats. This cannot be undone.
          </div>
        </div>
        <button
          type="button"
          className="button-secondary shrink-0 text-error"
          onClick={() => setConfirming(true)}
        >
          Delete...
        </button>
      </div>
    );
  }

  return (
    <form
      className="grid gap-3 rounded-xl border border-error/30 bg-error-light px-3.5 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (typed === agent.name && !busy) void remove();
      }}
    >
      <label className="grid gap-1.5">
        <span className="text-sm text-ink-900">
          Type <span className="font-semibold">{agent.name}</span> to delete this agent, its memory,
          and all of its chats.
        </span>
        <input
          autoFocus
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          spellCheck={false}
          className="field"
        />
      </label>
      {error && <p className="break-words text-xs text-error">{error}</p>}
      <div className="flex justify-end gap-2">
        <button
          type="button"
          className="button-secondary"
          disabled={busy}
          onClick={() => {
            setConfirming(false);
            setTyped("");
          }}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={typed !== agent.name || busy}
          className="inline-flex items-center justify-center gap-2 rounded-full bg-error px-4 py-1.5 text-sm font-medium text-white transition-opacity hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy && <Spinner className="h-3.5 w-3.5" />}
          Delete permanently
        </button>
      </div>
    </form>
  );
}

function DefaultModelSection({
  details,
  onUpdated,
}: {
  details: AgentDetails;
  onUpdated: (patch: Partial<AgentDetails>) => void;
}) {
  const models = useAppStore((state) => state.models);
  const updateAgent = useAppStore((state) => state.updateAgent);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: "saved" | "error"; text: string } | null>(null);

  const handleSelect = async (handle: string) => {
    if (!handle || handle === details.model || busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const updated = await updateAgent({ model: handle });
      onUpdated({ model: updated.model, contextWindow: updated.contextWindow });
      setStatus({ kind: "saved", text: "Saved" });
    } catch (failure) {
      setStatus({ kind: "error", text: errorMessage(failure) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid gap-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink-900">Default model</span>
        {busy && <Spinner className="h-3.5 w-3.5 text-muted" />}
      </div>
      <div className="flex items-center gap-3">
        <ModelPicker
          value={details.model}
          models={models}
          disabled={busy}
          placement="bottom"
          triggerClassName="chip max-w-full -ml-2.5"
          onChange={(handle) => void handleSelect(handle)}
        />
        {status && (
          <span
            role="status"
            className={`text-xs ${status.kind === "error" ? "text-error" : "text-success"}`}
          >
            {status.text}
          </span>
        )}
      </div>
      <p className="text-xs text-muted">
        Used for new chats. A chat keeps the model you pick for it.
      </p>
    </section>
  );
}

function ContextWindowSection({
  details,
  onUpdated,
}: {
  details: AgentDetails;
  onUpdated: (patch: Partial<AgentDetails>) => void;
}) {
  const models = useAppStore((state) => state.models);
  const updateAgent = useAppStore((state) => state.updateAgent);

  const modelDefaultWindow =
    models.find((item) => item.handle === details.model)?.contextWindow ?? null;
  const initialTokens = details.contextWindow ?? modelDefaultWindow ?? null;
  const initialPreset =
    details.contextWindow !== null && details.contextWindow !== undefined
      ? presetForContextWindow(details.contextWindow)
      : modelDefaultWindow !== null
        ? presetForContextWindow(modelDefaultWindow)
        : "128k";

  const [selectedPreset, setSelectedPreset] = useState<ContextWindowPresetId>(initialPreset);
  const [customOpen, setCustomOpen] = useState<boolean>(
    details.contextWindow !== null &&
      details.contextWindow !== undefined &&
      presetForContextWindow(details.contextWindow) === "custom",
  );
  const [customK, setCustomK] = useState<string>(() => customKFromTokens(initialTokens));
  const [customDirty, setCustomDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: "saved" | "error"; text: string } | null>(null);

  const customTokens = tokensForPreset("custom", customK);
  const liveTokens =
    selectedPreset === "custom"
      ? customDirty
        ? (customTokens ?? initialTokens)
        : (initialTokens ?? customTokens)
      : tokensForPreset(selectedPreset);

  const saveLimit = async (limit: number) => {
    setBusy(true);
    setStatus(null);
    try {
      const updated = await updateAgent({ contextWindowLimit: limit });
      onUpdated({ contextWindow: updated.contextWindow ?? limit });
      setCustomDirty(false);
      setStatus({ kind: "saved", text: "Saved" });
    } catch (failure) {
      setStatus({ kind: "error", text: errorMessage(failure) });
    } finally {
      setBusy(false);
    }
  };

  const handlePresetClick = (presetId: ContextWindowPresetId) => {
    if (busy) return;
    if (presetId === "custom") {
      setSelectedPreset("custom");
      setCustomOpen(true);
      setCustomDirty(false);
      if (!customK && liveTokens) setCustomK(customKFromTokens(liveTokens));
      return;
    }
    const tokens = tokensForPreset(presetId);
    if (!tokens) return;
    setSelectedPreset(presetId);
    setCustomOpen(false);
    setCustomDirty(false);
    setCustomK(customKFromTokens(tokens));
    void saveLimit(tokens);
  };

  const applyCustom = () => {
    if (busy) return;
    if (customTokens === null) {
      setStatus({ kind: "error", text: "Enter a positive number in thousands (k)." });
      return;
    }
    if (customTokens === details.contextWindow) return;
    void saveLimit(customTokens);
  };

  const pillBase =
    "inline-flex items-center justify-center rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";

  return (
    <section className="grid gap-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium text-ink-900">Context window</span>
        {status && (
          <span
            role="status"
            className={`text-xs ${status.kind === "error" ? "text-error" : "text-success"}`}
          >
            {status.text}
          </span>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {CONTEXT_WINDOW_PRESETS.map((preset) => {
          const active = !customOpen && selectedPreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              disabled={busy}
              aria-pressed={active}
              onClick={() => handlePresetClick(preset.id)}
              className={`${pillBase} ${
                active
                  ? "border-accent bg-accent-subtle text-ink-900"
                  : "border-border bg-transparent text-ink-800 hover:bg-surface-tertiary"
              }`}
            >
              {preset.label}
            </button>
          );
        })}

        <button
          type="button"
          disabled={busy}
          aria-pressed={customOpen || selectedPreset === "custom"}
          onClick={() => handlePresetClick("custom")}
          className={`${pillBase} ${
            customOpen || selectedPreset === "custom"
              ? "border-accent bg-accent-subtle text-ink-900"
              : "border-border bg-transparent text-ink-800 hover:bg-surface-tertiary"
          }`}
        >
          Custom
        </button>

        {customOpen && (
          <form
            className="inline-flex flex-wrap items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              applyCustom();
            }}
          >
            <input
              type="number"
              min={1}
              step={1}
              value={customK}
              disabled={busy}
              aria-label="Custom context window in thousands of tokens"
              onChange={(event) => {
                setSelectedPreset("custom");
                setCustomK(event.target.value);
                setCustomDirty(true);
                setStatus(null);
              }}
              onBlur={() => {
                if (customDirty && customTokens !== null && customTokens !== details.contextWindow) {
                  applyCustom();
                }
              }}
              className="field w-24 py-1 text-center text-xs"
            />
            <span className="text-xs text-muted">k</span>
            {customTokens !== null && (
              <span className="text-xs text-muted">
                = {customTokens.toLocaleString("en-US")} tokens
              </span>
            )}
            <button
              type="submit"
              disabled={busy || customTokens === null || customTokens === details.contextWindow}
              className="button-secondary px-3 py-1 text-xs"
            >
              Apply
            </button>
          </form>
        )}
      </div>

      <p className="text-xs leading-relaxed text-muted">
        How much of the conversation the agent holds at once (now{" "}
        {liveTokens !== null ? `${formatContextTokens(liveTokens)} tokens` : "default"}). Bigger
        remembers more of the chat directly but costs more and is slower; smaller compacts older
        messages sooner. Nothing is lost: the agent can still look up earlier messages.
      </p>
    </section>
  );
}

function ToolsSection({
  agentId,
  conversationId,
}: {
  agentId: string;
  conversationId: string | null;
}) {
  const [preference, setPreference] = useState<ToolsetPreference>("auto");
  const [loading, setLoading] = useState(() => Boolean(conversationId));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: "saved" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    window.bridge
      .getToolsetPreference({ agentId, conversationId })
      .then((result) => {
        if (cancelled) return;
        if (result.currentToolsetPreference) {
          setPreference(result.currentToolsetPreference);
        }
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setStatus({ kind: "error", text: errorMessage(failure) });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, conversationId]);

  const selectPreference = async (next: ToolsetPreference) => {
    if (!conversationId || saving) return;
    const previous = preference;
    setPreference(next);
    setSaving(true);
    setStatus(null);
    try {
      const result = await window.bridge.updateToolsetPreference({
        agentId,
        conversationId,
        preference: next,
      });
      if (result.currentToolsetPreference) {
        setPreference(result.currentToolsetPreference);
      }
      setStatus({ kind: "saved", text: "Saved" });
    } catch (failure) {
      setPreference(previous);
      setStatus({ kind: "error", text: errorMessage(failure) });
    } finally {
      setSaving(false);
    }
  };

  const disabled = !conversationId || saving;

  return (
    <section className="grid gap-3">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink-900">Tools</span>
          {(loading || saving) && <Spinner className="h-3.5 w-3.5 text-muted" />}
        </div>
        <p className="mt-1 text-xs text-muted">
          The built-in tools the agent can use, such as files, commands and the web.
        </p>
      </div>

      {!conversationId && (
        <p className="text-xs text-muted" role="status">
          Open a chat first.
        </p>
      )}

      <div
        role="radiogroup"
        aria-label="Tools"
        className={`grid gap-2.5 ${!conversationId ? "opacity-50" : ""}`}
      >
        {TOOLSET_OPTIONS.map((option) => (
          <label
            key={option.value}
            className={`flex items-start gap-2.5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
          >
            <input
              type="radio"
              name="agent-toolset"
              value={option.value}
              checked={preference === option.value}
              disabled={disabled}
              onChange={() => void selectPreference(option.value)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
            />
            <span className="grid gap-0.5">
              <span className="text-sm font-medium text-ink-900">{option.label}</span>
              <span className="text-xs text-muted">{option.description}</span>
            </span>
          </label>
        ))}
      </div>

      {status && (
        <p
          role={status.kind === "error" ? "alert" : "status"}
          className={`break-words text-xs ${status.kind === "error" ? "text-error" : "text-success"}`}
        >
          {status.text}
        </p>
      )}
    </section>
  );
}

function SecretsSection({ agentId }: { agentId: string }) {
  const [names, setNames] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [secretKey, setSecretKey] = useState("");
  const [secretValue, setSecretValue] = useState("");
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    window.bridge
      .listAgentSecrets(agentId)
      .then((list) => {
        if (!cancelled) setNames(list);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(errorMessage(failure));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    const key = secretKey.trim().toUpperCase();
    if (!key || !secretValue || busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await window.bridge.setAgentSecret({
        agentId,
        key,
        value: secretValue,
      });
      setNames(updated);
      setSecretKey("");
      setSecretValue("");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (key: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await window.bridge.deleteAgentSecret({ agentId, key });
      setNames(updated);
      setConfirmRemove(null);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="grid gap-3">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-medium text-ink-900">Secrets</span>
          {loading && <Spinner className="h-3.5 w-3.5 text-muted" />}
        </div>
        <p className="mt-1 text-xs leading-relaxed text-muted">
          Private values the agent&apos;s skills and tools can use, like an API key, without putting
          them in memory or chats. Values are never shown again.
        </p>
      </div>

      <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => void handleAdd(e)}>
        <input
          value={secretKey}
          disabled={busy}
          onChange={(event) => {
            setSecretKey(event.target.value.toUpperCase());
            setError(null);
          }}
          placeholder="NAME"
          spellCheck={false}
          autoComplete="off"
          aria-label="Secret name"
          className="field w-44 font-mono text-xs uppercase"
        />
        <input
          type="password"
          value={secretValue}
          disabled={busy}
          onChange={(event) => {
            setSecretValue(event.target.value);
            setError(null);
          }}
          placeholder="Value"
          autoComplete="new-password"
          aria-label="Secret value"
          className="field min-w-[180px] flex-1 font-mono text-xs"
        />
        <button
          type="submit"
          disabled={busy || !secretKey.trim() || !secretValue}
          className="button-secondary shrink-0"
        >
          Add
        </button>
      </form>

      {error && (
        <p className="break-words text-xs text-error" role="alert">
          {error}
        </p>
      )}

      {names.length > 0 && (
        <ul className="grid gap-1.5">
          {names.map((name) => (
            <li
              key={name}
              className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-secondary px-3.5 py-2"
            >
              <span className="min-w-0 truncate font-mono text-xs text-ink-900">{name}</span>
              {confirmRemove === name ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRemove(name)}
                    className="button-secondary px-2.5 py-1 text-xs text-error"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirmRemove(null)}
                    className="px-2 py-1 text-xs text-muted hover:text-ink-900"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmRemove(name)}
                  className="shrink-0 text-xs text-muted transition-colors hover:text-error"
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function DreamingSection({
  agentId,
  conversationId,
}: {
  agentId: string;
  conversationId: string | null;
}) {
  const [trigger, setTrigger] = useState<ReflectionTriggerMode>("off");
  const [stepCountText, setStepCountText] = useState("25");
  const [merge, setMerge] = useState<ReflectionMergeMode>("auto");
  const [mergeInstructions, setMergeInstructions] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(() => Boolean(conversationId));
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<{ kind: "saved" | "error"; text: string } | null>(null);

  useEffect(() => {
    if (!conversationId) return;
    let cancelled = false;
    window.bridge
      .getReflectionSettings({ agentId, conversationId })
      .then((snapshot) => {
        if (cancelled || !snapshot) return;
        setTrigger(snapshot.trigger);
        setStepCountText(String(snapshot.stepCount || 25));
        setMerge(snapshot.merge);
        setMergeInstructions(snapshot.mergeInstructions);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setStatus({ kind: "error", text: errorMessage(failure) });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, conversationId]);

  const parsedSteps = Math.round(Number(stepCountText));
  const stepsValid = Number.isInteger(parsedSteps) && parsedSteps > 0;

  const handleSave = async () => {
    if (!conversationId || saving) return;
    if (trigger === "step-count" && !stepsValid) {
      setStatus({ kind: "error", text: "Enter a positive whole number of steps." });
      return;
    }
    const effectiveSteps = stepsValid ? parsedSteps : 25;
    setSaving(true);
    setStatus(null);
    try {
      const saved = await window.bridge.setReflectionSettings({
        agentId,
        conversationId,
        settings: {
          trigger,
          stepCount: effectiveSteps,
          merge,
          ...(mergeInstructions !== undefined ? { mergeInstructions } : {}),
        },
      });
      if (saved) {
        setTrigger(saved.trigger);
        setStepCountText(String(saved.stepCount));
        setMerge(saved.merge);
        setMergeInstructions(saved.mergeInstructions);
      }
      setStatus({ kind: "saved", text: "Saved" });
    } catch (failure) {
      setStatus({ kind: "error", text: errorMessage(failure) });
    } finally {
      setSaving(false);
    }
  };

  const disabled = !conversationId || saving;

  return (
    <section className="rounded-xl border border-border bg-surface-secondary/30 p-5">
      <div className="grid gap-5">
        <div>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-ink-900">Dreaming</h2>
            {loading && <Spinner className="h-3.5 w-3.5 text-muted" />}
          </div>
          <p className="mt-1 text-xs text-muted">
            While you&apos;re away, the agent reflects on recent chats and updates its memory.
          </p>
        </div>

        {!conversationId && (
          <p className="text-xs text-muted" role="status">
            Open a chat first.
          </p>
        )}

        <div className={`grid gap-3 ${!conversationId ? "opacity-50" : ""}`}>
          <div className="text-xs font-medium text-ink-800">When to dream</div>
          <div role="radiogroup" aria-label="When to dream" className="grid gap-2.5">
            <label
              className={`flex items-start gap-2.5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="dream-trigger"
                value="off"
                checked={trigger === "off"}
                disabled={disabled}
                onChange={() => {
                  setTrigger("off");
                  setStatus(null);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
              />
              <span className="grid gap-0.5">
                <span className="text-sm text-ink-900">Off</span>
                <span className="text-xs text-muted">
                  The agent never dreams in the background.
                </span>
              </span>
            </label>

            <label
              className={`flex items-start gap-2.5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="dream-trigger"
                value="step-count"
                checked={trigger === "step-count"}
                disabled={disabled}
                onChange={() => {
                  setTrigger("step-count");
                  setStatus(null);
                }}
                className="mt-1 h-4 w-4 shrink-0 accent-accent"
              />
              <span className="grid gap-1">
                <span className="flex flex-wrap items-center gap-2 text-sm text-ink-900">
                  <span>Every</span>
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={stepCountText}
                    disabled={disabled}
                    aria-label="Dream every N steps"
                    onClick={(event) => {
                      event.stopPropagation();
                      setTrigger("step-count");
                    }}
                    onChange={(event) => {
                      setTrigger("step-count");
                      setStepCountText(event.target.value);
                      setStatus(null);
                    }}
                    className="field w-20 py-1 text-center text-xs"
                  />
                  <span>steps</span>
                </span>
                <span className="text-xs text-muted">After a set amount of activity.</span>
              </span>
            </label>

            <label
              className={`flex items-start gap-2.5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="dream-trigger"
                value="compaction-event"
                checked={trigger === "compaction-event"}
                disabled={disabled}
                onChange={() => {
                  setTrigger("compaction-event");
                  setStatus(null);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
              />
              <span className="grid gap-0.5">
                <span className="text-sm text-ink-900">When the chat is summarised</span>
                <span className="text-xs text-muted">
                  When older messages are summarised to make room.
                </span>
              </span>
            </label>
          </div>
        </div>

        <div className={`grid gap-3 ${!conversationId ? "opacity-50" : ""}`}>
          <div className="text-xs font-medium text-ink-800">What happens to the changes</div>
          <div role="radiogroup" aria-label="What happens to the changes" className="grid gap-2.5">
            <label
              className={`flex items-start gap-2.5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="dream-merge"
                value="auto"
                checked={merge === "auto"}
                disabled={disabled}
                onChange={() => {
                  setMerge("auto");
                  setStatus(null);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
              />
              <span className="grid gap-0.5">
                <span className="text-sm text-ink-900">Save them straight away</span>
                <span className="text-xs text-muted">Changes go straight into memory.</span>
              </span>
            </label>

            <label
              className={`flex items-start gap-2.5 ${disabled ? "cursor-not-allowed" : "cursor-pointer"}`}
            >
              <input
                type="radio"
                name="dream-merge"
                value="explicit"
                checked={merge === "explicit"}
                disabled={disabled}
                onChange={() => {
                  setMerge("explicit");
                  setStatus(null);
                }}
                className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
              />
              <span className="grid gap-0.5">
                <span className="text-sm text-ink-900">Double-check them first</span>
                <span className="text-xs text-muted">
                  A second pass checks and revises the changes first. Uses more of your model
                  allowance; it doesn&apos;t ask you.
                </span>
              </span>
            </label>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3">
          <p className="min-w-0 flex-1 break-words text-xs" role="status">
            {status && (
              <span className={status.kind === "error" ? "text-error" : "text-success"}>
                {status.text}
              </span>
            )}
          </p>
          <button
            type="button"
            disabled={disabled || (trigger === "step-count" && !stepsValid)}
            onClick={() => void handleSave()}
            className="button-primary shrink-0"
          >
            {saving && <Spinner className="h-3.5 w-3.5" />}
            Save dream settings
          </button>
        </div>
      </div>
    </section>
  );
}

function AgentSettingsBody({ agentId }: { agentId: string }) {
  const activeId = useAppStore((state) => state.activeId);
  const loadAgentAvatar = useAppStore((state) => state.loadAgentAvatar);
  const [details, setDetails] = useState<AgentDetails | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadAgentAvatar(agentId, true);
    window.bridge
      .getAgent(agentId)
      .then((agent) => {
        if (!cancelled) setDetails(agent);
      })
      .catch((failure: unknown) => {
        if (!cancelled) setError(errorMessage(failure));
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, loadAgentAvatar]);

  if (error) {
    return (
      <p className="break-words text-sm text-error" role="alert">
        {error}
      </p>
    );
  }

  if (!details) {
    return (
      <div className="flex justify-center py-12">
        <Spinner className="h-5 w-5 text-muted" />
      </div>
    );
  }

  const patchDetails = (patch: Partial<AgentDetails>) => {
    setDetails((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Read-only identity block */}
      <section className="grid gap-3">
        <div className="flex items-center gap-3.5">
          <AgentAvatar id={details.id} name={details.name} size="lg" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-[15px] font-semibold text-ink-900">{details.name}</div>
            {details.description && (
              <p className="mt-0.5 break-words text-[13px] text-muted">{details.description}</p>
            )}
          </div>
        </div>
        {details.system && (
          <div className="grid gap-1">
            <span className="text-xs font-medium text-muted">System prompt</span>
            <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-surface-secondary px-3.5 py-2.5 font-mono text-xs leading-relaxed text-ink-700">
              {details.system}
            </pre>
          </div>
        )}
      </section>

      <hr className="my-0 h-px border-0 bg-border" />

      {/* 2.1 Default model */}
      <DefaultModelSection details={details} onUpdated={patchDetails} />

      <hr className="my-0 h-px border-0 bg-border" />

      {/* 2.2 Context window */}
      <ContextWindowSection details={details} onUpdated={patchDetails} />

      <hr className="my-0 h-px border-0 bg-border" />

      {/* 2.3 Tools */}
      <ToolsSection
        key={`tools:${details.id}:${activeId ?? ""}`}
        agentId={details.id}
        conversationId={activeId}
      />

      <hr className="my-0 h-px border-0 bg-border" />

      {/* 2.4 Secrets */}
      <SecretsSection key={`secrets:${details.id}`} agentId={details.id} />

      <hr className="my-0 h-px border-0 bg-border" />

      {/* 2.5 Dreaming */}
      <DreamingSection
        key={`dreaming:${details.id}:${activeId ?? ""}`}
        agentId={details.id}
        conversationId={activeId}
      />

      <hr className="my-0 h-px border-0 bg-border" />

      <DeleteAgent agent={details} />
    </div>
  );
}

/** Full-page Agent settings view, reached from the agent name in the sidebar header. */
export function AgentSettingsView() {
  const agentId = useAppStore((state) => state.agentId);
  const closeAgentSettings = useAppStore((state) => state.closeAgentSettings);
  const isMac = window.bridge.platform === "darwin";

  return (
    <main className="flex h-full min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag relative flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        <button
          type="button"
          onClick={closeAgentSettings}
          aria-label="Back"
          title="Back"
          className={`absolute inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] text-muted transition-colors hover:bg-ink-900/5 hover:text-ink-900 ${isMac ? "left-20" : "left-4"}`}
        >
          <ArrowLeftIcon className="h-4 w-4" />
        </button>
        <span className="truncate text-[13px] font-medium text-ink-900">Agent settings</span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-3xl px-6 pb-12 pt-6">
          {agentId ? (
            <AgentSettingsBody key={agentId} agentId={agentId} />
          ) : (
            <p className="text-sm text-muted">No agent is selected.</p>
          )}
        </div>
      </div>
    </main>
  );
}
