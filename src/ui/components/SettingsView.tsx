import { useEffect, useState } from "react";
import {
  ACCENT_SWATCHES,
  clampBlur,
} from "../lib/appearance";
import { useAppStore, type SettingsTab } from "../store";
import type {
  AppSettings,
  BackendKind,
  GeneralSettingsUpdate,
  SavedConnection,
  SettingsUpdate,
  TextSize,
  ThemeMode,
} from "../types";
import { UserAvatar } from "./AgentAvatar";
import { ProvidersPanel } from "./ProvidersPanel";
import { ArrowLeftIcon, CloseIcon, FolderIcon, Spinner } from "./icons";

const api = window.bridge;
const isMac = window.bridge.platform === "darwin";

const NAV_ITEMS: Array<{ id: SettingsTab; label: string; beta?: boolean }> = [
  { id: "general", label: "General" },
  { id: "appearance", label: "Appearance" },
  { id: "connection", label: "Connection" },
  { id: "providers", label: "Model providers" },
  { id: "backups", label: "Backups" },
  { id: "mods", label: "Mods" },
  { id: "intentions", label: "Intentions", beta: true },
  { id: "diagnostics", label: "Diagnostics" },
  { id: "about", label: "About" },
];

const BACKENDS: Array<{ kind: BackendKind; label: string; detail: string }> = [
  {
    kind: "local",
    label: "This computer",
    detail: "Agents and their memory are stored on this machine. No account needed.",
  },
  {
    kind: "cloud",
    label: "Letta Cloud",
    detail: "Agents are stored in Letta Cloud. Tools still run on this machine.",
  },
  {
    kind: "remote",
    label: "Self-hosted server",
    detail: "Connect to a Letta app server you run yourself.",
  },
];

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="text-xs font-medium text-ink-700">{label}</span>
      {children}
      {hint && <span className="text-xs text-muted">{hint}</span>}
    </label>
  );
}

function GeneralCheckboxRow({
  label,
  subtitle,
  checked,
  disabled = false,
  note,
  onChange,
}: {
  label: string;
  subtitle: string;
  checked: boolean;
  disabled?: boolean;
  note?: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label
      className={`flex items-start gap-3 ${disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 shrink-0 rounded border-border accent-[var(--color-accent)]"
      />
      <span className="grid gap-0.5">
        <span className="text-[14px] font-semibold text-ink-900">{label}</span>
        <span className="text-[12px] leading-relaxed text-muted">{subtitle}</span>
        {note && <span className="text-[12px] text-warning">{note}</span>}
      </span>
    </label>
  );
}

function GeneralSection() {
  const prefs = useAppStore((state) => state.generalPreferences);
  const loadGeneralPreferences = useAppStore((state) => state.loadGeneralPreferences);
  const updateGeneralPreferences = useAppStore((state) => state.updateGeneralPreferences);
  const authEmail = useAppStore((state) => state.authEmail);
  const logout = useAppStore((state) => state.logout);

  useEffect(() => {
    void loadGeneralPreferences();
  }, [loadGeneralPreferences]);

  const toggle = (patch: GeneralSettingsUpdate) => {
    void updateGeneralPreferences(patch);
  };

  const versionLabel = prefs.appVersion ? `Alice Desktop ${prefs.appVersion}` : "Alice Desktop";

  return (
    <div className="grid gap-6">
      <h2 className="text-base font-semibold text-ink-900">General</h2>

      <div className="grid gap-5">
        <GeneralCheckboxRow
          label="Show the agent's reasoning"
          subtitle="The Thought sections in chat. The agent still reasons when they are hidden."
          checked={prefs.showReasoning}
          onChange={(showReasoning) => toggle({ showReasoning })}
        />

        <GeneralCheckboxRow
          label="Show tool executions"
          subtitle="The rows that say what the agent ran in chat, like a command or a file read. The agent still uses tools when they are hidden."
          checked={prefs.showToolExecutions}
          onChange={(showToolExecutions) => toggle({ showToolExecutions })}
        />

        <GeneralCheckboxRow
          label="Show how full the context is"
          subtitle="A small gauge by the message box, with token usage when you click it."
          checked={prefs.showContextGauge}
          onChange={(showContextGauge) => toggle({ showContextGauge })}
        />

        <GeneralCheckboxRow
          label="Keep running in the tray when closed"
          subtitle="The close button hides Alice by the clock, so your agent stays reachable. Quit from the tray icon."
          checked={prefs.keepRunningInTray}
          onChange={(keepRunningInTray) => toggle({ keepRunningInTray })}
        />

        <GeneralCheckboxRow
          label="Notifications"
          subtitle="When Alice isn't in front: when your agent replies, or needs your approval or an answer."
          checked={prefs.osNotifications}
          onChange={(osNotifications) => toggle({ osNotifications })}
        />

        <GeneralCheckboxRow
          label="Start Alice Desktop when Windows starts"
          subtitle="It opens quietly in the tray, so your agent is reachable without opening the window. Works in the installed app."
          checked={prefs.loginItem.supported ? prefs.startAtLogin : false}
          disabled={!prefs.loginItem.supported}
          note={!prefs.loginItem.supported ? prefs.loginItem.reason : undefined}
          onChange={(startAtLogin) => toggle({ startAtLogin })}
        />
      </div>

      <div className="flex items-center justify-between gap-4 border-t border-border pt-5">
        <div className="min-w-0">
          <div className="text-[14px] font-semibold text-ink-900">Account</div>
          <div className="truncate text-[12px] text-muted">
            {authEmail ? `Signed in as ${authEmail}` : "Signed in"}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void logout()}
          className="button-secondary shrink-0"
        >
          Sign out
        </button>
      </div>

      <p className="text-xs text-muted">
        {versionLabel}. Updates download by themselves in the installed app.
      </p>
    </div>
  );
}

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  return (
    <div className="grid gap-2">
      <span className="text-[13px] font-medium text-ink-700">{label}</span>
      <div
        role="radiogroup"
        aria-label={label}
        className="grid grid-cols-3 rounded-xl border border-border bg-surface-secondary p-1"
      >
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(option.value)}
              className={`rounded-lg px-3 py-2 text-[13px] transition-colors ${
                selected
                  ? "border border-border bg-surface-tertiary font-semibold text-ink-900 shadow-soft"
                  : "border border-transparent text-muted hover:text-ink-900"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function AppearanceSection() {
  const prefs = useAppStore((state) => state.appearancePreferences);
  const loadAppearancePreferences = useAppStore((state) => state.loadAppearancePreferences);
  const updateAppearancePreferences = useAppStore((state) => state.updateAppearancePreferences);
  const pickBackgroundImage = useAppStore((state) => state.pickBackgroundImage);
  const removeBackgroundImage = useAppStore((state) => state.removeBackgroundImage);
  const pickUserPicture = useAppStore((state) => state.pickUserPicture);
  const removeUserPicture = useAppStore((state) => state.removeUserPicture);

  useEffect(() => {
    void loadAppearancePreferences();
  }, [loadAppearancePreferences]);

  const blur = clampBlur(prefs.backgroundBlur);
  const isPresetSwatch =
    prefs.accentColor !== null &&
    ACCENT_SWATCHES.some((s) => s.hex.toLowerCase() === prefs.accentColor?.toLowerCase());
  const isCustomAccent = prefs.accentColor !== null && !isPresetSwatch;

  return (
    <div className="grid gap-7">
      <h2 className="text-base font-semibold text-ink-900">Appearance</h2>

      <SegmentedControl<ThemeMode>
        label="Theme"
        value={prefs.theme}
        options={[
          { value: "system", label: "System" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
        onChange={(theme) => void updateAppearancePreferences({ theme })}
      />

      <SegmentedControl<TextSize>
        label="Text size"
        value={prefs.textSize}
        options={[
          { value: "small", label: "Small" },
          { value: "medium", label: "Medium" },
          { value: "large", label: "Large" },
        ]}
        onChange={(textSize) => void updateAppearancePreferences({ textSize })}
      />

      <div className="grid gap-3">
        <div className="grid gap-0.5">
          <span className="text-[14px] font-semibold text-ink-900">Theme colour</span>
          <span className="text-[12px] text-muted">
            App-wide accent for buttons, links, active items and focus rings.
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void updateAppearancePreferences({ accentColor: null })}
            aria-pressed={prefs.accentColor === null}
            className={`rounded-full border px-3.5 py-1.5 text-[12px] font-medium transition-all ${
              prefs.accentColor === null
                ? "border-ink-900 bg-surface-tertiary text-ink-900 ring-2 ring-ink-900/25"
                : "border-border bg-surface text-ink-800 hover:bg-surface-tertiary"
            }`}
          >
            Alice
          </button>

          {ACCENT_SWATCHES.map((swatch) => {
            const selected = prefs.accentColor?.toLowerCase() === swatch.hex.toLowerCase();
            return (
              <button
                key={swatch.id}
                type="button"
                aria-label={swatch.label}
                title={swatch.label}
                aria-pressed={selected}
                onClick={() => void updateAppearancePreferences({ accentColor: swatch.hex })}
                className={`h-7 w-7 shrink-0 rounded-full transition-transform hover:scale-105 ${
                  selected ? "ring-2 ring-ink-900 ring-offset-2 ring-offset-surface" : ""
                }`}
                style={{ backgroundColor: swatch.hex }}
              />
            );
          })}

          <label className="inline-flex cursor-pointer items-center gap-2">
            <span
              className={`relative flex h-7 w-12 items-center justify-center rounded-lg border border-border bg-surface-secondary p-1 transition-all ${
                isCustomAccent ? "ring-2 ring-ink-900 ring-offset-2 ring-offset-surface" : ""
              }`}
            >
              <span
                className="h-full w-full rounded"
                style={{
                  backgroundColor: prefs.accentColor ?? "var(--color-accent)",
                }}
              />
              <input
                type="color"
                aria-label="Any colour"
                value={prefs.accentColor ?? "#8b5cf6"}
                onChange={(event) =>
                  void updateAppearancePreferences({ accentColor: event.target.value })
                }
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </span>
            <span className="text-[12px] text-muted">Any colour</span>
          </label>
        </div>
      </div>

      <div className="grid gap-3">
        <div className="flex items-center gap-3.5">
          <div className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-border bg-surface-secondary">
            {prefs.backgroundUrl ? (
              <img
                src={prefs.backgroundUrl}
                alt="Chat background"
                className="h-full w-full object-cover"
              />
            ) : (
              <FolderIcon className="h-5 w-5 text-muted" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[14px] font-semibold text-ink-900">Background</div>
            <div className="truncate text-[12px] text-muted">
              A picture behind your chats, blurred so the words stay easy to read.
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-3">
            {prefs.backgroundUrl && (
              <button
                type="button"
                onClick={() => void removeBackgroundImage()}
                className="text-[13px] text-muted transition-colors hover:text-ink-900"
              >
                Remove
              </button>
            )}
            <button
              type="button"
              onClick={() => void pickBackgroundImage()}
              className="button-secondary px-4 py-1.5 text-[13px]"
            >
              {prefs.backgroundUrl ? "Change…" : "Choose…"}
            </button>
          </div>
        </div>

        <div className="grid gap-1.5">
          <div className="text-[12px] text-muted tabular-nums">Blur · {blur} px</div>
          <input
            type="range"
            aria-label="Background blur"
            min={0}
            max={20}
            step={1}
            value={blur}
            onChange={(event) =>
              void updateAppearancePreferences({ backgroundBlur: Number(event.target.value) })
            }
            className="w-full cursor-pointer accent-[var(--color-accent)]"
          />
          <div className="flex justify-between text-[11px] text-muted">
            <span>Sharp</span>
            <span>Blurred</span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-3.5">
        <UserAvatar />
        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-semibold text-ink-900">Your picture</div>
          <div className="text-[12px] text-muted">
            Shown beside your messages. Stays on this computer.
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {prefs.userPictureUrl && (
            <button
              type="button"
              onClick={() => void removeUserPicture()}
              className="text-[13px] text-muted transition-colors hover:text-ink-900"
            >
              Remove
            </button>
          )}
          <button
            type="button"
            onClick={() => void pickUserPicture()}
            className="button-secondary px-4 py-1.5 text-[13px]"
          >
            Choose…
          </button>
        </div>
      </div>
    </div>
  );
}

function ConnectionPanel({ settings }: { settings: AppSettings }) {
  const connection = useAppStore((state) => state.connection);
  const saveSettings = useAppStore((state) => state.saveSettings);
  const reconnect = useAppStore((state) => state.reconnect);

  const [backend, setBackend] = useState(settings.backend);
  const [mode, setMode] = useState<"local" | "remote-env" | "cloud-only">("local");
  const [remoteEnv, setRemoteEnv] = useState<{ running: boolean } | null>(null);
  const [envName, setEnvName] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiBaseUrl, setApiBaseUrl] = useState(settings.apiBaseUrl);
  const [serverUrl, setServerUrl] = useState(settings.serverUrl);
  const [serverToken, setServerToken] = useState("");
  const [composioApiKey, setComposioApiKey] = useState("");
  const [composioTesting, setComposioTesting] = useState(false);
  const [composioTestResult, setComposioTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [savedConnections, setSavedConnections] = useState<SavedConnection[]>([]);
  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void api.getRemoteEnvName().then(setEnvName);
    void api.getExecutionMode().then((m) => setMode(m));
    void api.getRemoteEnvStatus().then(setRemoteEnv);
    void api.listSavedConnections().then(setSavedConnections);
  }, []);

  const save = async () => {
    setSaving(true);
    setSavedNotice(false);
    setError(null);
    const update: SettingsUpdate = { backend };
    if (backend === "cloud") {
      update.apiBaseUrl = apiBaseUrl;
      // An empty field keeps the saved key.
      if (apiKey.trim()) update.apiKey = apiKey;
    }
    if (backend === "remote") {
      update.serverUrl = serverUrl;
      if (serverToken.trim()) update.serverToken = serverToken;
    }
    if (composioApiKey.trim()) {
      update.composioApiKey = composioApiKey.trim();
    }
    try {
      const savedMode = await api.getExecutionMode();
      if (mode !== savedMode) await api.setExecutionMode(mode);
      const savedName = await api.getRemoteEnvName();
      if (envName.trim() !== savedName) {
        const applied = await api.setRemoteEnvName({ name: envName.trim() });
        setEnvName(applied);
      }
      await saveSettings(update);
      setApiKey("");
      setServerToken("");
      setComposioApiKey("");
      setSavedNotice(true);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setSaving(false);
    }
  };

  const testComposio = async () => {
    setComposioTesting(true);
    setComposioTestResult(null);
    try {
      const res = await api.testComposioConnection(
        composioApiKey.trim() ? { apiKey: composioApiKey.trim() } : undefined,
      );
      if (res.ok) {
        const countText =
          typeof res.totalItems === "number" ? ` (${res.totalItems} toolkits available)` : "";
        setComposioTestResult({ ok: true, message: `Connected${countText}.` });
      } else {
        setComposioTestResult({ ok: false, message: res.error ?? "Connection failed." });
      }
    } catch (failure) {
      setComposioTestResult({
        ok: false,
        message: failure instanceof Error ? failure.message : String(failure),
      });
    } finally {
      setComposioTesting(false);
    }
  };

  const canSave = backend !== "remote" || serverUrl.trim().length > 0;

  const persistConnection = async (name: string) => {
    setSavedConnections(await api.saveCurrentConnection(name));
    setSaveName("");
  };

  return (
    <form
      className="grid gap-5"
      onChange={() => setSavedNotice(false)}
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) void save();
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-xs font-medium text-ink-700">What the app runs locally</legend>
        {([
          {
            id: "local",
            label: "Private server (this app)",
            detail:
              "The app runs its own agent server on this computer. Full local file access. Server stops when the app closes.",
          },
          {
            id: "remote-env",
            label: "App starts a Letta remote",
            detail: remoteEnv?.running
              ? "Running — the app started a remote registration for this computer; it stops when the app stops or the setting changes."
              : "Every time the app starts, it registers this computer as a Letta remote (letta server, no local port). Stops when the app stops or the setting changes.",
          },
          {
            id: "cloud-only",
            label: "Neither — connect only",
            detail:
              "The app runs nothing locally. Sessions execute in the cloud sandbox or on any Letta remote you have running (picked per conversation) — never this machine's files.",
          },
        ] as const).map((option) => (
          <label
            key={option.id}
            className={`flex cursor-pointer gap-3 rounded-xl border px-3.5 py-3 transition-colors ${mode === option.id ? "border-accent bg-accent-subtle" : "border-border hover:bg-surface-tertiary"}`}
          >
            <input
              type="radio"
              name="executionMode"
              className="mt-1 accent-[var(--color-accent)]"
              checked={mode === option.id}
              onChange={() => setMode(option.id)}
            />
            <span>
              <span className="block text-sm font-medium text-ink-900">{option.label}</span>
              <span className="block text-xs text-muted">{option.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {mode === "remote-env" && (
        <div className="grid gap-2">
          <div className="text-xs font-medium text-ink-700">Remote name</div>
          <div className="flex gap-2">
            <input
              value={envName}
              onChange={(event) => setEnvName(event.target.value)}
              placeholder="defaults to alice-desktop@<hostname>"
              className="field font-mono"
            />
            <span className="self-center text-xs text-muted">applied when you Save</span>
          </div>
          <p className="text-xs text-muted">
            The name this computer registers under. Saving applies it and restarts the registration;
            other clients pick it from their environment picker.
          </p>
        </div>
      )}

      <fieldset className="grid gap-2">
        <legend className="mb-2 text-xs font-medium text-ink-700">Where your agents live</legend>
        {BACKENDS.map((option) => (
          <label
            key={option.kind}
            className={`flex cursor-pointer gap-3 rounded-xl border px-3.5 py-3 transition-colors ${backend === option.kind ? "border-accent bg-accent-subtle" : "border-border hover:bg-surface-tertiary"}`}
          >
            <input
              type="radio"
              name="backend"
              className="mt-1 accent-[var(--color-accent)]"
              checked={backend === option.kind}
              onChange={() => setBackend(option.kind)}
            />
            <span>
              <span className="block text-sm font-medium text-ink-900">{option.label}</span>
              <span className="block text-xs text-muted">{option.detail}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {backend === "remote" && mode === "cloud-only" && (
        <div
          role="alert"
          className="rounded-xl border border-warning/30 bg-warning-light px-3.5 py-2.5 text-xs text-warning"
        >
          "Neither — connect only" requires Letta Cloud credentials and only applies to Letta Cloud.
          With "Self-hosted server" selected, the app will connect directly to your self-hosted
          server URL.
        </div>
      )}
      {backend === "remote" && mode === "remote-env" && (
        <div
          role="alert"
          className="rounded-xl border border-warning/30 bg-warning-light px-3.5 py-2.5 text-xs text-warning"
        >
          "App starts a Letta remote" only applies to Letta Cloud. With "Self-hosted server"
          selected, the app will connect directly to your self-hosted server URL.
        </div>
      )}
      {backend === "local" && (mode === "cloud-only" || mode === "remote-env") && (
        <div
          role="alert"
          className="rounded-xl border border-warning/30 bg-warning-light px-3.5 py-2.5 text-xs text-warning"
        >
          This execution mode requires Letta Cloud credentials and routes sessions through Letta
          Cloud instead of storing agents locally on this computer.
        </div>
      )}

      {savedConnections.length > 0 && (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-xs font-medium text-ink-700">Saved connections</legend>
          {savedConnections.map((conn) => (
            <div
              key={conn.id}
              className="flex items-center gap-3 rounded-xl border border-border px-3.5 py-2.5"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-ink-900">{conn.name}</span>
                <span className="block truncate font-mono text-[11px] text-muted">
                  {conn.backend === "remote" && (conn.serverUrl ?? "remote")}
                  {conn.backend === "cloud" && (conn.apiBaseUrl || "api.letta.com")}
                  {conn.backend === "local" && "this computer"}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  void api.switchSavedConnection({ id: conn.id });
                  window.location.reload();
                }}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-medium text-ink-900 hover:bg-surface-tertiary"
              >
                Switch
              </button>
              <button
                type="button"
                onClick={() =>
                  void api.deleteSavedConnection({ id: conn.id }).then(setSavedConnections)
                }
                className="rounded-lg px-2 py-1.5 text-xs font-medium text-muted hover:text-ink-900"
                aria-label={`Delete ${conn.name}`}
              >
                <CloseIcon className="h-4 w-4" />
              </button>
            </div>
          ))}
        </fieldset>
      )}

      <div className="grid gap-2">
        <div className="text-xs font-medium text-ink-700">Save current connection as…</div>
        <div className="flex gap-2">
          <input
            value={saveName}
            onChange={(event) => setSaveName(event.target.value)}
            placeholder="e.g. Work laptop, Homelab server"
            className="field"
          />
          <button
            type="button"
            disabled={saveName.trim().length === 0}
            onClick={() => void persistConnection(saveName)}
            className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-ink-900 hover:bg-surface-tertiary disabled:opacity-50"
          >
            Save
          </button>
        </div>
        <p className="text-xs text-muted">
          Snapshots the backend, URL, and credentials above under a name you pick. Switching applies
          the snapshot and reconnects.
        </p>
      </div>

      {backend === "cloud" && (
        <div className="grid gap-3">
          <Field
            label="API key"
            hint={
              settings.hasApiKey
                ? "A key is saved. Enter a new one to replace it."
                : "Create one at app.letta.com/settings. Leave empty if you ran `letta login`."
            }
          >
            <input
              type="password"
              autoComplete="off"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder={settings.hasApiKey ? "Saved" : "sk-let-..."}
              className="field font-mono"
            />
          </Field>
          <Field label="API base URL" hint="Optional. Leave empty for api.letta.com.">
            <input
              value={apiBaseUrl}
              onChange={(event) => setApiBaseUrl(event.target.value)}
              placeholder="https://api.letta.com"
              className="field font-mono"
            />
          </Field>
        </div>
      )}

      {backend === "remote" && (
        <div className="grid gap-3">
          <Field
            label="Server URL"
            hint="Start one with: letta server --backend local --listen ws://127.0.0.1:4500"
          >
            <input
              value={serverUrl}
              onChange={(event) => setServerUrl(event.target.value)}
              placeholder="ws://127.0.0.1:4500"
              className="field font-mono"
            />
          </Field>
          <Field
            label="Access token"
            hint={
              settings.hasServerToken
                ? "A token is saved. Enter a new one to replace it."
                : "Only needed if the server was started with --ws-auth."
            }
          >
            <input
              type="password"
              autoComplete="off"
              value={serverToken}
              onChange={(event) => setServerToken(event.target.value)}
              placeholder={settings.hasServerToken ? "Saved" : "Optional"}
              className="field font-mono"
            />
          </Field>
        </div>
      )}

      <fieldset className="grid gap-2.5 rounded-xl border border-border p-3.5">
        <legend className="px-1 text-xs font-medium text-ink-700">Composio</legend>
        <Field
          label="Project API key"
          hint={
            settings.hasComposioApiKey
              ? "A key is saved encrypted. Enter a new one to replace it."
              : "Stored once app-wide, encrypted. Used for managed connector OAuth and MCP sessions."
          }
        >
          <div className="flex gap-2">
            <input
              type="password"
              autoComplete="off"
              value={composioApiKey}
              onChange={(event) => setComposioApiKey(event.target.value)}
              placeholder={settings.hasComposioApiKey ? "Saved" : "ak_..."}
              className="field min-w-0 flex-1 font-mono"
            />
            <button
              type="button"
              disabled={composioTesting}
              onClick={() => void testComposio()}
              className="button-secondary shrink-0 px-3 py-1.5 text-xs"
            >
              {composioTesting ? "Testing…" : "Test connection"}
            </button>
          </div>
        </Field>
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 text-xs" role="status">
            {composioTestResult && (
              <span className={composioTestResult.ok ? "text-success" : "text-error"}>
                {composioTestResult.message}
              </span>
            )}
          </div>
          {settings.hasComposioApiKey && (
            <button
              type="button"
              onClick={() => void saveSettings({ composioApiKey: null })}
              className="text-xs text-muted hover:text-error"
            >
              Remove saved key
            </button>
          )}
        </div>
      </fieldset>

      <div className="flex items-center gap-3 border-t border-border pt-4">
        <div className="min-w-0 flex-1 text-xs" role="status">
          {error ? (
            <span className="text-error">{error}</span>
          ) : savedNotice ? (
            <span className="text-success">Saved</span>
          ) : !connection || connection.status === "connecting" ? (
            <span className="flex items-center gap-2 text-muted">
              <Spinner className="h-3 w-3" />
              Connecting
            </span>
          ) : connection.status === "ready" ? (
            <span className="text-success">Connected to {connection.detail}</span>
          ) : (
            <span className="flex items-start gap-2 text-error">
              <span className="min-w-0 break-words">{connection.error}</span>
              <button type="button" className="shrink-0 underline" onClick={reconnect}>
                Retry
              </button>
            </span>
          )}
        </div>
        <button type="submit" className="button-primary" disabled={!canSave || saving}>
          {saving && <Spinner className="h-3.5 w-3.5" />}
          Save
        </button>
      </div>
    </form>
  );
}

function PlaceholderSection({ label, beta }: { label: string; beta?: boolean }) {
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-2">
        <h2 className="text-base font-semibold text-ink-900">{label}</h2>
        {beta && (
          <span className="rounded bg-surface-tertiary px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
            BETA
          </span>
        )}
      </div>
      <p className="text-sm text-muted">This section is not available yet.</p>
    </div>
  );
}

export function SettingsView() {
  const tab = useAppStore((state) => state.settingsTab);
  const settings = useAppStore((state) => state.settings);
  const openSettings = useAppStore((state) => state.openSettings);
  const closeSettings = useAppStore((state) => state.closeSettings);

  const activeItem = NAV_ITEMS.find((item) => item.id === tab) ?? NAV_ITEMS[0]!;

  return (
    <main className="flex h-full min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag relative flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        <button
          type="button"
          onClick={closeSettings}
          aria-label="Back"
          title="Back"
          className={`absolute inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[13px] text-muted transition-colors hover:bg-ink-900/5 hover:text-ink-900 ${isMac ? "left-20" : "left-4"}`}
        >
          <ArrowLeftIcon className="h-4 w-4" />
        </button>
        <span className="truncate text-[13px] font-medium text-ink-900">Settings</span>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <nav
          aria-label="Settings sections"
          className="flex w-[200px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-border px-3 py-4"
        >
          {NAV_ITEMS.map((item) => {
            const active = item.id === tab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openSettings(item.id)}
                aria-current={active ? "page" : undefined}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                  active
                    ? "bg-accent-subtle font-medium text-ink-900"
                    : "text-muted hover:bg-ink-900/5 hover:text-ink-800"
                }`}
              >
                <span className="truncate">{item.label}</span>
                {item.beta && (
                  <span className="shrink-0 rounded bg-surface-tertiary px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                    BETA
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-6 pb-12 pt-6">
            {tab === "general" ? (
              <GeneralSection />
            ) : tab === "appearance" ? (
              <AppearanceSection />
            ) : tab === "connection" ? (
              <div className="grid gap-4">
                <h2 className="text-base font-semibold text-ink-900">Connection</h2>
                {settings ? (
                  <ConnectionPanel settings={settings} />
                ) : (
                  <div className="flex justify-center py-10">
                    <Spinner className="h-5 w-5 text-muted" />
                  </div>
                )}
              </div>
            ) : tab === "providers" ? (
              <div className="grid gap-2">
                <h2 className="text-base font-semibold text-ink-900">Model providers</h2>
                <ProvidersPanel />
              </div>
            ) : (
              <PlaceholderSection label={activeItem.label} beta={activeItem.beta} />
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
