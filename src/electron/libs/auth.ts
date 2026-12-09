import type { AuthLoginInput, AuthLoginResult, AuthSessionCheckResult } from "../types.js";
import { disconnect, startRuntime } from "./runtime.js";
import { clearAuthSession, getAuthApiUrl, getAuthSession, setAuthSession } from "./settings.js";

/**
 * Main-process authentication service for the Alice backend.
 *
 * Contract:
 *   POST {API}/auth/login   body { email, password } -> 200 { accessToken, user }
 *   GET  {API}/auth/me      Authorization: Bearer <accessToken> -> 200 { user } | 401
 *   POST {API}/auth/logout  Authorization: Bearer <accessToken> -> 204
 *
 * Refresh tokens are issued in an httpOnly cookie that is not readable from
 * this desktop app. For this first cut, silent refresh is intentionally not
 * implemented: when the accessToken expires, GET /auth/me returns 401, the
 * stored token is cleared, and the app returns to the login screen.
 *
 * Security boundaries:
 * - The accessToken stays exclusively in the main process and is never sent to
 *   the renderer over IPC, never written to localStorage, and never logged.
 * - Passwords are never persisted, cached, or logged.
 */

const AUTH_TIMEOUT_MS = 15_000;
const LOGOUT_TIMEOUT_MS = 5_000;

const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const JSON_SECRET_FIELD_PATTERN = /("(?:accessToken|access_token|password|token)")\s*:\s*"[^"]*"/gi;

type RuntimeAuthHooks = {
  onAuthenticated: () => void;
  onUnauthenticated: () => Promise<void>;
};

let runtimeHooks: RuntimeAuthHooks = {
  onAuthenticated: () => startRuntime(),
  onUnauthenticated: () => disconnect().catch(() => undefined),
};

let sessionVerified = false;
let inFlightCheck: Promise<AuthSessionCheckResult> | null = null;

export function isAuthSessionVerified(): boolean {
  return sessionVerified;
}

/** Test-only / lifecycle hook override for wiring runtime start/stop. */
export function setAuthRuntimeHooks(hooks: Partial<RuntimeAuthHooks>): void {
  runtimeHooks = {
    onAuthenticated: hooks.onAuthenticated ?? (() => startRuntime()),
    onUnauthenticated: hooks.onUnauthenticated ?? (() => disconnect().catch(() => undefined)),
  };
}

/** Test-only reset of in-memory verification state. */
export function resetAuthStateForTests(): void {
  sessionVerified = false;
  inFlightCheck = null;
}

/**
 * Redact bearer tokens, JWTs, JSON secret fields, the active accessToken, and
 * any caller-supplied secrets from log lines or error strings.
 */
export function redactAuthSecrets(text: string, extraSecrets: readonly string[] = []): string {
  if (!text) return text;
  let result = text
    .replace(BEARER_PATTERN, "Bearer [REDACTED]")
    .replace(JWT_PATTERN, "[REDACTED]")
    .replace(JSON_SECRET_FIELD_PATTERN, '$1:"[REDACTED]"');

  const activeToken = getAuthSession()?.accessToken;
  const secrets = activeToken ? [...extraSecrets, activeToken] : extraSecrets;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      result = result.split(secret).join("[REDACTED]");
    }
  }
  return result;
}

function validBaseUrl(raw: string): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return raw.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

async function safeJson(response: Response): Promise<Record<string, unknown> | null> {
  try {
    const parsed = (await response.json()) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function extractErrorCode(error: unknown): string {
  if (!error || typeof error !== "object") return "";
  const record = error as { code?: unknown; name?: unknown; cause?: unknown };
  if (typeof record.code === "string" && record.code) return record.code;
  if (record.cause && typeof record.cause === "object") {
    const causeCode = (record.cause as { code?: unknown }).code;
    if (typeof causeCode === "string" && causeCode) return causeCode;
  }
  return typeof record.name === "string" ? record.name : "";
}

function describeNetworkError(error: unknown, context: "login" | "verify"): string {
  const code = extractErrorCode(error);
  if (code === "ECONNREFUSED" || code === "TimeoutError" || code === "AbortError" || code === "ETIMEDOUT") {
    return context === "verify"
      ? "Could not reach the server to verify your session. Check your connection and try again."
      : "Could not reach the server. It may be temporarily down.";
  }
  return context === "verify"
    ? "No internet connection. Check your network and try again."
    : "No internet connection. Check your network and try again.";
}

function extractUserEmail(payload: Record<string, unknown> | null): string | null {
  if (!payload) return null;
  const user = payload.user;
  if (user && typeof user === "object" && !Array.isArray(user)) {
    const email = (user as { email?: unknown }).email;
    if (typeof email === "string" && email.trim()) return email.trim();
  }
  return null;
}

async function runCheckAuthSession(fetchImpl: typeof fetch): Promise<AuthSessionCheckResult> {
  const session = getAuthSession();
  if (!session || !session.accessToken) {
    sessionVerified = false;
    return { status: "unauthenticated" };
  }

  const baseUrl = validBaseUrl(getAuthApiUrl());
  if (!baseUrl) {
    sessionVerified = false;
    return {
      status: "network_error",
      message: "The authentication server is not configured. Set ALICE_AUTH_API_URL and try again.",
    };
  }

  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/auth/me`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${session.accessToken}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
  } catch (error) {
    // Network errors are NOT 401: preserve the stored token so offline restarts
    // can retry without logging the user out.
    sessionVerified = false;
    return {
      status: "network_error",
      message: describeNetworkError(error, "verify"),
    };
  }

  if (response.status === 200) {
    const payload = await safeJson(response);
    const email = extractUserEmail(payload) ?? session.email;
    if (email && email !== session.email) {
      setAuthSession({ accessToken: session.accessToken, email });
    }
    sessionVerified = true;
    runtimeHooks.onAuthenticated();
    return { status: "authenticated", email };
  }

  if (response.status === 401 || response.status === 402 || response.status === 403) {
    // Silent refresh is not implemented in this first cut; 401 (expired/invalid
    // token) or 402/403 (revoked access) clears the local token and returns to login.
    sessionVerified = false;
    clearAuthSession();
    await runtimeHooks.onUnauthenticated();
    return { status: "unauthenticated" };
  }

  // 5xx or 429: temporary server failure, NOT 401 -> keep session and offer retry.
  sessionVerified = false;
  return {
    status: "network_error",
    message:
      response.status === 429
        ? "Too many requests. Please wait a moment and try again."
        : "The server is temporarily unavailable. Please try again in a moment.",
  };
}

export function checkAuthSession(options?: { fetchImpl?: typeof fetch }): Promise<AuthSessionCheckResult> {
  if (options?.fetchImpl) {
    return runCheckAuthSession(options.fetchImpl);
  }
  if (!inFlightCheck) {
    inFlightCheck = runCheckAuthSession(fetch).finally(() => {
      inFlightCheck = null;
    });
  }
  return inFlightCheck;
}

export async function authLogin(
  input: AuthLoginInput,
  options?: { fetchImpl?: typeof fetch },
): Promise<AuthLoginResult> {
  const email = typeof input?.email === "string" ? input.email.trim() : "";
  const password = typeof input?.password === "string" ? input.password : "";

  if (!email || !password) {
    return { ok: false, message: "Enter your email and password." };
  }

  const baseUrl = validBaseUrl(getAuthApiUrl());
  if (!baseUrl) {
    return {
      ok: false,
      message: "The authentication server is not configured. Set ALICE_AUTH_API_URL and try again.",
    };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  let response: Response;
  try {
    response = await fetchImpl(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(AUTH_TIMEOUT_MS),
    });
  } catch (error) {
    return { ok: false, message: describeNetworkError(error, "login") };
  }

  if (response.status === 200) {
    const payload = await safeJson(response);
    const accessToken =
      typeof payload?.accessToken === "string" ? payload.accessToken.trim() : "";
    if (!accessToken) {
      return {
        ok: false,
        message: "The server returned an unexpected response. Please try again.",
      };
    }

    const resolvedEmail = extractUserEmail(payload) ?? email;
    const saveResult = setAuthSession({ accessToken, email: resolvedEmail });
    sessionVerified = true;
    runtimeHooks.onAuthenticated();
    return {
      ok: true,
      email: resolvedEmail,
      ...(saveResult.warning ? { persistenceWarning: saveResult.warning } : {}),
    };
  }

  if (response.status === 401) {
    return { ok: false, message: "Invalid email or password." };
  }
  if (response.status === 402 || response.status === 403) {
    return { ok: false, message: "This account does not have access to Alice." };
  }
  if (response.status === 429) {
    return { ok: false, message: "Too many sign-in attempts. Please wait a moment and try again." };
  }
  if (response.status >= 500) {
    return { ok: false, message: "The server is currently unavailable. Please try again later." };
  }
  return {
    ok: false,
    message: "Unable to sign in. Please check your email and password and try again.",
  };
}

export async function authLogout(options?: { fetchImpl?: typeof fetch }): Promise<void> {
  const existing = getAuthSession();
  sessionVerified = false;
  clearAuthSession();
  await runtimeHooks.onUnauthenticated();

  const baseUrl = validBaseUrl(getAuthApiUrl());
  if (!existing?.accessToken || !baseUrl) {
    return;
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  // Best-effort remote logout: do not block the UI or throw if the request fails.
  try {
    void Promise.resolve(
      fetchImpl(`${baseUrl}/auth/logout`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${existing.accessToken}`,
        },
        signal: AbortSignal.timeout(LOGOUT_TIMEOUT_MS),
      }),
    ).catch(() => undefined);
  } catch {
    // Ignore synchronous fetch failures during logout.
  }
}
