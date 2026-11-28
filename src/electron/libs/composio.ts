import { shell } from "electron";
import type {
  ComposioAccountSummary,
  ComposioAuthConfig,
  ComposioConnectedAccount,
  ComposioSessionState,
  ComposioToolkit,
  ComposioToolkitPage,
  ConnectComposioResult,
} from "../types.js";
import {
  getLettaSettingsPath,
  removeAgentMcpServer,
  writeAgentMcpServer,
} from "./letta-settings.js";
import { startCallbackServer, type CallbackServer } from "./oauth-callback.js";
import {
  getComposioApiKey,
  getComposioAuthConfigId,
  getComposioEnabledToolkits,
  getComposioSessionId,
  setComposioAuthConfigId,
  setComposioEnabledToolkits,
  setComposioSessionId,
} from "./settings.js";

const COMPOSIO_BASE_URL = "https://backend.composio.dev/api/v3.1";
const POLL_INTERVAL_MS = 1_500;
const POLL_TIMEOUT_MS = 90_000;

export const COMPOSIO_MCP_SERVER_NAME = "composio";

type ActiveConnect = {
  aborted: boolean;
  callbackServer: CallbackServer | null;
};

const activeConnects = new Map<string, ActiveConnect>();

/**
 * Derive a stable, unique Composio `user_id` from the agent id.
 * Never returns `"default"`, an email, or a display name.
 */
export function composioUserIdForAgent(agentId: string): string {
  const trimmed = agentId.trim();
  if (!trimmed || trimmed.toLowerCase() === "default") {
    throw new Error("A valid, non-default agent id is required for Composio isolation.");
  }
  return trimmed;
}

/** Strip any occurrence of the secret API key from an error message. */
export function redactSecret(text: string, secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return text;
  return text.split(trimmed).join("[REDACTED]");
}

function requireApiKey(override?: string): string {
  const key = (override ?? getComposioApiKey()).trim();
  if (!key) {
    throw new Error("Composio API key is not configured. Add it in Settings.");
  }
  return key;
}

async function composioFetch<T>(
  path: string,
  options: {
    apiKey: string;
    method?: "GET" | "POST" | "PATCH";
    body?: unknown;
  },
): Promise<T> {
  const url = `${COMPOSIO_BASE_URL}${path}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? "GET",
      headers: {
        "x-api-key": options.apiKey,
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error);
    throw new Error(`Composio request failed: ${redactSecret(raw, options.apiKey)}`, {
      cause: error,
    });
  }

  const rawText = await response.text();
  if (!response.ok) {
    let detail = rawText;
    try {
      const parsed = JSON.parse(rawText) as { message?: unknown; error?: { message?: unknown } | unknown };
      if (typeof parsed.message === "string") detail = parsed.message;
      else if (parsed.error && typeof parsed.error === "object" && typeof (parsed.error as { message?: unknown }).message === "string") {
        detail = (parsed.error as { message: string }).message;
      } else if (typeof parsed.error === "string") {
        detail = parsed.error;
      }
    } catch {
      // keep rawText
    }
    const clean = redactSecret(detail.trim() || `HTTP ${response.status}`, options.apiKey);
    throw new Error(`Composio API error (${response.status}): ${clean}`);
  }

  try {
    return JSON.parse(rawText) as T;
  } catch {
    throw new Error("Composio API returned invalid JSON.");
  }
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function normalizeCategories(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) result.push(item.trim());
    else if (item && typeof item === "object") {
      const name = (item as { name?: unknown; slug?: unknown }).name ?? (item as { slug?: unknown }).slug;
      if (typeof name === "string" && name.trim()) result.push(name.trim());
    }
  }
  return result;
}

function normalizeToolkit(raw: Record<string, unknown>): ComposioToolkit {
  const meta = raw.meta && typeof raw.meta === "object" ? (raw.meta as Record<string, unknown>) : {};
  const authSchemes = Array.isArray(raw.auth_schemes)
    ? raw.auth_schemes.filter((s): s is string => typeof s === "string")
    : [];
  const toolsCountRaw = meta.tools_count ?? raw.tools_count;

  const authGuideUrl = asString(raw.auth_guide_url) || asString(meta.auth_guide_url) || null;

  return {
    slug: asString(raw.slug),
    name: asString(raw.name) || asString(raw.slug),
    description: asString(meta.description) || asString(raw.description),
    logo: asString(meta.logo) || asString(raw.logo),
    categories: normalizeCategories(meta.categories ?? raw.categories),
    auth_schemes: authSchemes,
    no_auth: Boolean(raw.no_auth),
    auth_guide_url: authGuideUrl,
    tools_count: typeof toolsCountRaw === "number" && Number.isFinite(toolsCountRaw) ? toolsCountRaw : 0,
    type: asString(raw.type) || "native",
    toolkit_type: asString(raw.toolkit_type) || "api",
  };
}

export async function testComposioConnection(
  apiKeyOverride?: string,
): Promise<{ ok: boolean; totalItems?: number; error?: string }> {
  const apiKey = (apiKeyOverride ?? getComposioApiKey()).trim();
  if (!apiKey) {
    return { ok: false, error: "Enter a Composio API key first." };
  }
  try {
    const data = await composioFetch<{ items?: unknown[]; total_items?: number }>("/toolkits?limit=1", {
      apiKey,
    });
    return {
      ok: true,
      ...(typeof data.total_items === "number" ? { totalItems: data.total_items } : {}),
    };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return { ok: false, error: redactSecret(msg, apiKey) };
  }
}

export async function listComposioToolkits(options: {
  search?: string;
  limit?: number;
  cursor?: string | null;
} = {}): Promise<ComposioToolkitPage> {
  const apiKey = requireApiKey();
  const params = new URLSearchParams();
  params.set("limit", String(options.limit ?? 24));
  if (options.search?.trim()) params.set("search", options.search.trim());
  if (options.cursor?.trim()) params.set("cursor", options.cursor.trim());

  const data = await composioFetch<{
    items?: Array<Record<string, unknown>>;
    next_cursor?: string | null;
    total_items?: number;
  }>(`/toolkits?${params.toString()}`, { apiKey });

  return {
    items: (data.items ?? []).map(normalizeToolkit).filter((item) => item.slug.length > 0),
    next_cursor: typeof data.next_cursor === "string" && data.next_cursor ? data.next_cursor : null,
    total_items: typeof data.total_items === "number" ? data.total_items : 0,
  };
}

export async function listComposioAuthConfigs(toolkitSlug: string): Promise<ComposioAuthConfig[]> {
  const apiKey = requireApiKey();
  const slug = toolkitSlug.trim();
  if (!slug) throw new Error("Toolkit slug is required.");

  const data = await composioFetch<{ items?: Array<Record<string, unknown>> }>(
    `/auth_configs?toolkit_slug=${encodeURIComponent(slug)}`,
    { apiKey },
  );

  return (data.items ?? []).map((item) => {
    const toolkit = item.toolkit && typeof item.toolkit === "object" ? (item.toolkit as Record<string, unknown>) : {};
    return {
      id: asString(item.id),
      type: item.type === "custom" ? "custom" : "default",
      auth_scheme: asString(item.auth_scheme),
      is_composio_managed: Boolean(item.is_composio_managed),
      status: asString(item.status),
      toolkit: {
        slug: asString(toolkit.slug) || slug,
        name: asString(toolkit.name) || slug,
      },
    };
  });
}

/**
 * Prefer an auth config with `is_composio_managed: true` and `status: "ENABLED"`,
 * falling back to any `status: "ENABLED"` config, or `null` when none exists.
 */
export function selectPreferredAuthConfig(
  configs: readonly ComposioAuthConfig[],
): ComposioAuthConfig | null {
  const enabled = configs.filter((config) => config.status.toUpperCase() === "ENABLED" && config.id);
  if (enabled.length === 0) return null;
  return enabled.find((config) => config.is_composio_managed) ?? enabled[0] ?? null;
}

function normalizeConnectedAccount(raw: Record<string, unknown>): ComposioConnectedAccount {
  const toolkit = raw.toolkit && typeof raw.toolkit === "object" ? (raw.toolkit as Record<string, unknown>) : {};
  const authConfig = raw.auth_config && typeof raw.auth_config === "object" ? (raw.auth_config as Record<string, unknown>) : {};
  const state = raw.state && typeof raw.state === "object" ? (raw.state as Record<string, unknown>) : {};
  const val = state.val && typeof state.val === "object" ? (state.val as Record<string, unknown>) : {};

  return {
    id: asString(raw.id),
    toolkitSlug: asString(toolkit.slug),
    status: asString(raw.status) || asString(val.status) || "UNKNOWN",
    authConfigId: asString(authConfig.id),
    isDisabled: Boolean(raw.is_disabled),
    createdAt: asString(raw.created_at),
    updatedAt: asString(raw.updated_at),
  };
}

function accountTimestampMs(account: ComposioConnectedAccount): number {
  const parsed = Date.parse(account.updatedAt || account.createdAt || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

/**
 * Filter connected accounts to usable `ACTIVE` rows deduplicated by toolkit
 * slug (keeping the newest account and recording `accountCount`), and track
 * `EXPIRED` accounts separately for toolkits that have no `ACTIVE` account.
 * Pending/transient statuses (`INITIALIZING`, `INITIATED`, etc.) are omitted.
 */
export function summarizeConnectedAccounts(
  accounts: readonly ComposioConnectedAccount[],
): ComposioAccountSummary {
  const activeBySlug = new Map<string, ComposioConnectedAccount[]>();
  const expiredBySlug = new Map<string, ComposioConnectedAccount[]>();

  for (const account of accounts) {
    if (!account.id || !account.toolkitSlug) continue;
    const status = account.status.toUpperCase();
    if (status === "ACTIVE") {
      const list = activeBySlug.get(account.toolkitSlug) ?? [];
      list.push(account);
      activeBySlug.set(account.toolkitSlug, list);
    } else if (status === "EXPIRED") {
      const list = expiredBySlug.get(account.toolkitSlug) ?? [];
      list.push(account);
      expiredBySlug.set(account.toolkitSlug, list);
    }
  }

  const pickNewest = (list: ComposioConnectedAccount[]): ComposioConnectedAccount =>
    [...list].sort((a, b) => accountTimestampMs(b) - accountTimestampMs(a))[0]!;

  const active: ComposioConnectedAccount[] = [];
  for (const group of activeBySlug.values()) {
    const newest = pickNewest(group);
    active.push({ ...newest, accountCount: group.length });
  }

  const expired: ComposioConnectedAccount[] = [];
  for (const [slug, group] of expiredBySlug.entries()) {
    if (activeBySlug.has(slug)) continue;
    expired.push(pickNewest(group));
  }

  return { active, expired };
}

export async function listComposioConnectedAccounts(
  agentId: string,
): Promise<ComposioAccountSummary> {
  const apiKey = requireApiKey();
  const userId = composioUserIdForAgent(agentId);
  const data = await composioFetch<{ items?: Array<Record<string, unknown>> }>(
    `/connected_accounts?user_id=${encodeURIComponent(userId)}`,
    { apiKey },
  );
  const normalized = (data.items ?? []).map(normalizeConnectedAccount);
  return summarizeConnectedAccounts(normalized);
}

type ToolRouterSessionResponse = {
  session_id?: string;
  mcp?: {
    type?: string;
    url?: string;
    headers?: Record<string, string>;
  };
  config?: {
    user_id?: string;
    toolkits?: unknown;
  };
};

/**
 * Parse `session.config.toolkits` returned by Composio Tool Router.
 * Returns `null` when no explicit enable filter is present.
 */
export function parseSessionEnabledToolkits(toolkits: unknown): string[] | null {
  if (toolkits == null) return null;
  if (Array.isArray(toolkits)) {
    return toolkits
      .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
      .map((entry) => entry.trim());
  }
  if (typeof toolkits === "object") {
    const record = toolkits as { enable?: unknown; enabled?: unknown };
    const candidate = Array.isArray(record.enable)
      ? record.enable
      : Array.isArray(record.enabled)
        ? record.enabled
        : null;
    if (candidate) {
      return candidate
        .filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0)
        .map((entry) => entry.trim());
    }
  }
  return null;
}

function extractSessionMcp(
  session: ToolRouterSessionResponse,
  apiKey: string,
): { sessionId: string; url: string; headers: Record<string, string> } | null {
  if (typeof session.session_id !== "string" || !session.session_id) return null;
  const url = session.mcp?.url;
  if (typeof url !== "string" || !url) return null;

  // Composio's REST schema returns `mcp: { type, url }`; SDK synthesizes `x-api-key` headers.
  const rawHeaders = session.mcp?.headers;
  const headers: Record<string, string> =
    rawHeaders && typeof rawHeaders === "object" && Object.keys(rawHeaders).length > 0
      ? rawHeaders
      : { "x-api-key": apiKey };

  return { sessionId: session.session_id, url, headers };
}

/**
 * Inspect this agent's stored Tool Router session and enabled toolkit list.
 * Distinguishes between "no session yet", "readable", and "unreadable" so the
 * UI can safely lock checkboxes when live session state cannot be confirmed.
 */
export async function getComposioSessionState(agentId: string): Promise<ComposioSessionState> {
  const userId = composioUserIdForAgent(agentId);
  const sessionId = getComposioSessionId(agentId);
  const storedEnabled = getComposioEnabledToolkits(agentId) ?? null;

  if (!sessionId) {
    return { status: "none" };
  }

  let apiKey: string;
  try {
    apiKey = requireApiKey();
  } catch (error) {
    return {
      status: "unreadable",
      sessionId,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  try {
    const session = await composioFetch<ToolRouterSessionResponse>(
      `/tool_router/session/${encodeURIComponent(sessionId)}`,
      { apiKey },
    );
    const ownedByUser = !session.config?.user_id || session.config.user_id === userId;
    if (!ownedByUser || !session.session_id) {
      return {
        status: "unreadable",
        sessionId,
        error: "Session ownership mismatch or incomplete session payload.",
      };
    }
    const parsedToolkits = parseSessionEnabledToolkits(session.config?.toolkits);
    return {
      status: "ok",
      sessionId: session.session_id,
      enabledToolkits: parsedToolkits ?? storedEnabled,
    };
  } catch (error) {
    return {
      status: "unreadable",
      sessionId,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function patchSessionToolkits(
  sessionId: string,
  enabledToolkits: string[],
  apiKey: string,
): Promise<ToolRouterSessionResponse> {
  return composioFetch<ToolRouterSessionResponse>(
    `/tool_router/session/${encodeURIComponent(sessionId)}`,
    {
      apiKey,
      method: "PATCH",
      body: { toolkits: { enable: enabledToolkits } },
    },
  );
}

/**
 * Reuse this agent's persisted Tool Router session if valid and owned by this agent's `user_id`,
 * or create a fresh session scoped strictly to this agent's `user_id`.
 * When `enabledToolkits` is provided, creates or PATCHes the session with `{ toolkits: { enable } }`.
 */
export async function getOrCreateAgentMcpSession(
  agentId: string,
  enabledToolkits?: string[],
): Promise<{
  sessionId: string;
  url: string;
  headers: Record<string, string>;
}> {
  const apiKey = requireApiKey();
  const userId = composioUserIdForAgent(agentId);
  const existingSessionId = getComposioSessionId(agentId);
  const targetToolkits = enabledToolkits ?? getComposioEnabledToolkits(agentId) ?? undefined;

  if (existingSessionId) {
    try {
      const existing = await composioFetch<ToolRouterSessionResponse>(
        `/tool_router/session/${encodeURIComponent(existingSessionId)}`,
        { apiKey },
      );
      const extracted = extractSessionMcp(existing, apiKey);
      const ownedByUser = !existing.config?.user_id || existing.config.user_id === userId;
      if (extracted && ownedByUser) {
        if (targetToolkits !== undefined) {
          const patched = await patchSessionToolkits(extracted.sessionId, targetToolkits, apiKey);
          const patchedExtracted = extractSessionMcp(patched, apiKey);
          if (patchedExtracted) return patchedExtracted;
        }
        return extracted;
      }
    } catch {
      // Stored session missing or unreachable — create a new one for this agent below.
    }
  }

  const created = await composioFetch<ToolRouterSessionResponse>("/tool_router/session", {
    apiKey,
    method: "POST",
    body:
      targetToolkits !== undefined
        ? { user_id: userId, toolkits: { enable: targetToolkits } }
        : { user_id: userId },
  });
  const extracted = extractSessionMcp(created, apiKey);
  if (!extracted) {
    throw new Error("Composio session response did not include mcp.url.");
  }
  setComposioSessionId(agentId, extracted.sessionId);
  return extracted;
}

export async function attachComposioToAgent(
  agentId: string,
  enabledToolkits?: string[],
): Promise<{
  sessionId: string;
  settingsPath: string;
  backupPath: string;
}> {
  const session = await getOrCreateAgentMcpSession(agentId, enabledToolkits);
  const written = await writeAgentMcpServer(
    agentId,
    {
      name: COMPOSIO_MCP_SERVER_NAME,
      transport: "http",
      url: session.url,
      headers: session.headers,
    },
    getLettaSettingsPath(),
  );
  return { sessionId: session.sessionId, ...written };
}

function uniqueToolkits(list: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * Enable or disable a single toolkit for an agent via the agent's Tool Router session.
 * Never turns on a toolkit whose authorization is not `ACTIVE` (unless `no_auth`).
 */
export async function toggleComposioToolkit(
  agentId: string,
  toolkitSlug: string,
  enabled: boolean,
): Promise<{ sessionId: string; enabledToolkits: string[] }> {
  const apiKey = requireApiKey();
  const slug = toolkitSlug.trim();
  if (!slug) throw new Error("Toolkit slug is required.");

  const summary = await listComposioConnectedAccounts(agentId);
  const isActive = summary.active.some((account) => account.toolkitSlug === slug);

  if (enabled && !isActive) {
    const toolkit = await getComposioToolkit(slug).catch(() => null);
    if (!toolkit?.no_auth) {
      throw new Error(
        `Toolkit "${slug}" has no ACTIVE authorization for this agent. Reconnect it before turning it on.`,
      );
    }
  }

  const sessionState = await getComposioSessionState(agentId);
  const stored = getComposioEnabledToolkits(agentId);
  const baseline =
    (sessionState.status === "ok" ? sessionState.enabledToolkits : null) ??
    stored ??
    summary.active.map((account) => account.toolkitSlug);

  const next = enabled
    ? uniqueToolkits([...baseline, slug])
    : uniqueToolkits(baseline.filter((item) => item !== slug));

  let sessionId: string;
  if (sessionState.status === "ok") {
    const patched = await patchSessionToolkits(sessionState.sessionId, next, apiKey);
    const extracted = extractSessionMcp(patched, apiKey);
    sessionId = extracted?.sessionId ?? sessionState.sessionId;
    if (enabled && extracted) {
      await writeAgentMcpServer(
        agentId,
        {
          name: COMPOSIO_MCP_SERVER_NAME,
          transport: "http",
          url: extracted.url,
          headers: extracted.headers,
        },
        getLettaSettingsPath(),
      );
    }
  } else {
    const attached = await attachComposioToAgent(agentId, next);
    sessionId = attached.sessionId;
  }

  setComposioEnabledToolkits(agentId, next);
  return { sessionId, enabledToolkits: next };
}

/**
 * Toggle the agent-level Composio master switch (`composio` MCP server presence
 * in `agents[].mcpServers`). Preserves per-toolkit selections when turned off.
 */
export async function setComposioMasterEnabled(
  agentId: string,
  enabled: boolean,
): Promise<{ enabled: boolean; sessionId: string | null; enabledToolkits: string[] }> {
  if (!enabled) {
    const existingSessionId = getComposioSessionId(agentId);
    const stored = getComposioEnabledToolkits(agentId) ?? [];
    if (existingSessionId) {
      try {
        const apiKey = requireApiKey();
        await patchSessionToolkits(existingSessionId, [], apiKey);
      } catch {
        // Still remove local MCP entry even if remote PATCH fails.
      }
    }
    await removeAgentMcpServer(agentId, COMPOSIO_MCP_SERVER_NAME, getLettaSettingsPath());
    return { enabled: false, sessionId: existingSessionId, enabledToolkits: stored };
  }

  const summary = await listComposioConnectedAccounts(agentId);
  const activeSet = new Set(summary.active.map((a) => a.toolkitSlug));
  const stored = getComposioEnabledToolkits(agentId);
  const desired = stored
    ? uniqueToolkits(stored.filter((slug) => activeSet.has(slug) || stored.includes(slug)))
    : uniqueToolkits(summary.active.map((a) => a.toolkitSlug));

  const attached = await attachComposioToAgent(agentId, desired);
  setComposioEnabledToolkits(agentId, desired);
  return { enabled: true, sessionId: attached.sessionId, enabledToolkits: desired };
}

type LinkResponse = {
  link_token?: string;
  redirect_url?: string;
  expires_at?: string;
  connected_account_id?: string;
};

async function pollConnectedAccountActive(
  connectedAccountId: string,
  apiKey: string,
  state: ActiveConnect,
): Promise<void> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (state.aborted) throw new Error("Sign-in cancelled.");
    const account = await composioFetch<Record<string, unknown>>(
      `/connected_accounts/${encodeURIComponent(connectedAccountId)}`,
      { apiKey },
    );
    const normalized = normalizeConnectedAccount(account);
    const status = normalized.status.toUpperCase();
    if (status === "ACTIVE") return;
    if (status === "FAILED" || status === "EXPIRED") {
      throw new Error(`Composio connection ended with status ${status}.`);
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  throw new Error("Timed out waiting for the Composio connection to become ACTIVE.");
}

export function cancelComposioConnect(agentId: string): void {
  const state = activeConnects.get(agentId);
  if (!state) return;
  state.aborted = true;
  state.callbackServer?.abort();
}

export async function getComposioToolkit(toolkitSlug: string): Promise<ComposioToolkit | null> {
  const apiKey = requireApiKey();
  const slug = toolkitSlug.trim();
  if (!slug) return null;
  try {
    const raw = await composioFetch<Record<string, unknown>>(
      `/toolkits/${encodeURIComponent(slug)}`,
      { apiKey },
    );
    const normalized = normalizeToolkit(raw);
    if (normalized.slug) return normalized;
  } catch {
    // Fallback to search query if direct slug lookup is unavailable.
  }
  const page = await listComposioToolkits({ search: slug, limit: 10 });
  return page.items.find((item) => item.slug === slug) ?? null;
}

type CreateAuthConfigResponse = {
  toolkit?: { slug?: string };
  auth_config?: {
    id?: string;
    auth_scheme?: string;
    is_composio_managed?: boolean;
    managed_app_id?: string | null;
  };
};

async function createManagedAuthConfigRequest(
  toolkitSlug: string,
  toolkitName: string,
): Promise<string> {
  const apiKey = requireApiKey();
  const response = await composioFetch<CreateAuthConfigResponse>("/auth_configs", {
    apiKey,
    method: "POST",
    body: {
      toolkit: { slug: toolkitSlug },
      auth_config: {
        type: "use_composio_managed_auth",
        name: toolkitName || toolkitSlug,
      },
    },
  });
  const id = response.auth_config?.id;
  if (typeof id !== "string" || !id.trim()) {
    throw new Error("Composio auth config creation response did not include auth_config.id.");
  }
  return id;
}

export type AuthConfigResolutionDeps = {
  listAuthConfigs?: (slug: string) => Promise<ComposioAuthConfig[]>;
  createManagedAuthConfig?: (slug: string, name: string) => Promise<string>;
  getStoredAuthConfigId?: (slug: string) => string | null;
  saveAuthConfigId?: (slug: string, id: string | null) => void;
  getToolkitInfo?: (slug: string) => Promise<ComposioToolkit | null>;
};

export type AuthConfigResolution =
  | { skipAuth: true; toolkit: ComposioToolkit | null }
  | { skipAuth: false; authConfigId: string; created: boolean; toolkit: ComposioToolkit | null };

/**
 * Resolve an existing auth config for `toolkitSlug`, or create a Composio-managed
 * auth config on miss and persist its id per toolkit for reuse across agents.
 * Toolkits with `no_auth: true` skip auth config resolution entirely.
 */
export async function resolveAuthConfigForToolkit(
  toolkitSlug: string,
  toolkitHint?: Partial<ComposioToolkit>,
  deps: AuthConfigResolutionDeps = {},
): Promise<AuthConfigResolution> {
  const slug = toolkitSlug.trim();
  if (!slug) throw new Error("Toolkit slug is required.");

  const getToolkitInfo = deps.getToolkitInfo ?? getComposioToolkit;
  const listAuthConfigs = deps.listAuthConfigs ?? listComposioAuthConfigs;
  const createManagedAuthConfig = deps.createManagedAuthConfig ?? createManagedAuthConfigRequest;
  const getStoredAuthConfigId = deps.getStoredAuthConfigId ?? getComposioAuthConfigId;
  const saveAuthConfigId = deps.saveAuthConfigId ?? setComposioAuthConfigId;

  let toolkit: ComposioToolkit | null =
    toolkitHint && typeof toolkitHint.no_auth === "boolean"
      ? {
          slug,
          name: toolkitHint.name ?? slug,
          description: toolkitHint.description ?? "",
          logo: toolkitHint.logo ?? "",
          categories: toolkitHint.categories ?? [],
          auth_schemes: toolkitHint.auth_schemes ?? [],
          no_auth: toolkitHint.no_auth,
          auth_guide_url: toolkitHint.auth_guide_url ?? null,
          tools_count: toolkitHint.tools_count ?? 0,
          type: toolkitHint.type ?? "native",
          toolkit_type: toolkitHint.toolkit_type ?? "api",
        }
      : await getToolkitInfo(slug).catch(() => null);

  if (toolkit?.no_auth) {
    return { skipAuth: true, toolkit };
  }

  const configs = await listAuthConfigs(slug);
  const preferred = selectPreferredAuthConfig(configs);
  if (preferred) {
    saveAuthConfigId(slug, preferred.id);
    return { skipAuth: false, authConfigId: preferred.id, created: false, toolkit };
  }

  const storedId = getStoredAuthConfigId(slug);
  if (storedId && !configs.some((config) => config.id === storedId && config.status.toUpperCase() !== "ENABLED")) {
    return { skipAuth: false, authConfigId: storedId, created: false, toolkit };
  }

  const toolkitName = toolkit?.name || toolkitHint?.name || slug;
  try {
    const createdId = await createManagedAuthConfig(slug, toolkitName);
    saveAuthConfigId(slug, createdId);
    return { skipAuth: false, authConfigId: createdId, created: true, toolkit };
  } catch (error) {
    if (!toolkit?.auth_guide_url || toolkit.auth_schemes.length === 0) {
      const fetched = await getToolkitInfo(slug).catch(() => null);
      if (fetched) toolkit = fetched;
    }
    const detail = error instanceof Error ? error.message : String(error);
    const schemes =
      toolkit && toolkit.auth_schemes.length > 0 ? toolkit.auth_schemes.join(", ") : "unknown";
    const guide = toolkit?.auth_guide_url ? ` Auth guide: ${toolkit.auth_guide_url}` : "";
    throw new Error(
      `Could not create a Composio-managed auth config for "${toolkitName}" (${detail}). Supported auth schemes: ${schemes}.${guide} Configure an auth config in the Composio dashboard if this toolkit requires custom credentials.`,
      { cause: error },
    );
  }
}

async function enableToolkitAfterConnect(
  agentId: string,
  toolkitSlug: string,
  attachAgent: (agentId: string, enabledToolkits?: string[]) => Promise<{ sessionId: string }>,
): Promise<string> {
  const existingStored = getComposioEnabledToolkits(agentId);
  let base: string[];
  if (existingStored !== null) {
    base = existingStored;
  } else {
    const current = await listComposioConnectedAccounts(agentId).catch(() => ({
      active: [],
      expired: [],
    }));
    base = current.active.map((account) => account.toolkitSlug);
  }
  const next = uniqueToolkits([...base, toolkitSlug]);
  setComposioEnabledToolkits(agentId, next);
  const attached = await attachAgent(agentId, next);
  return attached.sessionId;
}

export async function connectComposioToolkit(
  agentId: string,
  toolkitSlug: string,
  toolkitHint?: Partial<ComposioToolkit>,
  deps: {
    resolveAuth?: typeof resolveAuthConfigForToolkit;
    attachAgent?: (agentId: string, enabledToolkits?: string[]) => Promise<{ sessionId: string }>;
    openExternal?: (url: string) => Promise<void>;
    startCallback?: typeof startCallbackServer;
    createLink?: (body: { auth_config_id: string; user_id: string; callback_url: string }) => Promise<LinkResponse>;
    pollActive?: typeof pollConnectedAccountActive;
  } = {},
): Promise<ConnectComposioResult> {
  const apiKey = requireApiKey();
  const userId = composioUserIdForAgent(agentId);
  const attachAgent = deps.attachAgent ?? attachComposioToAgent;

  const resolution = await (deps.resolveAuth ?? resolveAuthConfigForToolkit)(
    toolkitSlug,
    toolkitHint,
  );

  if (resolution.skipAuth) {
    const sessionId = await enableToolkitAfterConnect(agentId, toolkitSlug, attachAgent);
    return {
      connectedAccountId: null,
      toolkitSlug,
      status: "NO_AUTH",
      sessionId,
      restartRequired: true,
      authConfigId: null,
      redirectUrl: null,
      skippedAuth: true,
    };
  }

  // Cancel any stale pending connect for this agent.
  cancelComposioConnect(agentId);

  const callbackServer = await (deps.startCallback ?? startCallbackServer)();
  const state: ActiveConnect = { aborted: false, callbackServer };
  activeConnects.set(agentId, state);

  try {
    const link = await (
      deps.createLink ??
      ((body) =>
        composioFetch<LinkResponse>("/connected_accounts/link", {
          apiKey,
          method: "POST",
          body,
        }))
    )({
      auth_config_id: resolution.authConfigId,
      user_id: userId,
      callback_url: callbackServer.url,
    });

    if (!link.connected_account_id) {
      throw new Error("Composio link response did not include connected_account_id.");
    }

    if (link.redirect_url) {
      await (deps.openExternal ?? ((url) => shell.openExternal(url)))(link.redirect_url);
      const callbackResult = await callbackServer.waitForResult();
      if (!callbackResult.ok) {
        throw new Error(callbackResult.error ?? "Sign-in did not complete.");
      }
    } else {
      await callbackServer.close();
    }

    await (deps.pollActive ?? pollConnectedAccountActive)(link.connected_account_id, apiKey, state);
    const sessionId = await enableToolkitAfterConnect(agentId, toolkitSlug, attachAgent);
    return {
      connectedAccountId: link.connected_account_id,
      toolkitSlug,
      status: "ACTIVE",
      sessionId,
      restartRequired: true,
      authConfigId: resolution.authConfigId,
      redirectUrl: link.redirect_url ?? null,
      skippedAuth: false,
    };
  } finally {
    if (activeConnects.get(agentId) === state) {
      activeConnects.delete(agentId);
    }
    await callbackServer.close();
  }
}
