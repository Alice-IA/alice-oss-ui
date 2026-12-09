import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type SettingsModule = typeof import("../../src/electron/libs/settings");
type AuthModule = typeof import("../../src/electron/libs/auth");

let appData: string;
let userData: string;
let encryptionAvailable: boolean;
let settings: SettingsModule;
let auth: AuthModule;

vi.mock("electron", () => ({
  app: { getPath: (name: string) => (name === "appData" ? appData : userData) },
  safeStorage: {
    isEncryptionAvailable: () => encryptionAvailable,
    encryptString: (value: string) => Buffer.from(value.split("").reverse().join("")),
    decryptString: (value: Buffer) => value.toString().split("").reverse().join(""),
  },
}));

const settingsFilePath = () => join(userData, "settings.json");

async function loadFreshModules() {
  vi.resetModules();
  settings = await import("../../src/electron/libs/settings");
  auth = await import("../../src/electron/libs/auth");
}

function jsonResponse(status: number, body?: unknown): Response {
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(async () => {
  appData = mkdtempSync(join(tmpdir(), "alice-auth-test-"));
  userData = join(appData, "Alice Desktop");
  encryptionAvailable = true;
  vi.stubEnv("ALICE_AUTH_API_URL", "https://auth.alice.test");
  vi.stubEnv("ALICE_API_URL", "");
  await loadFreshModules();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(appData, { recursive: true, force: true });
});

describe("main-process auth service", () => {
  it("returns unauthenticated without calling fetch or starting runtime when no token is saved", async () => {
    const onAuthenticated = vi.fn();
    const onUnauthenticated = vi.fn(async () => undefined);
    auth.setAuthRuntimeHooks({ onAuthenticated, onUnauthenticated });

    const fetchMock = vi.fn<typeof fetch>();
    const result = await auth.checkAuthSession({ fetchImpl: fetchMock });

    expect(result).toEqual({ status: "unauthenticated" });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(auth.isAuthSessionVerified()).toBe(false);
  });

  it("verifies a stored token via GET /auth/me -> 200 and starts runtime", async () => {
    settings.setAuthSession({ accessToken: "tok_valid_123", email: "alice@example.com" });
    const onAuthenticated = vi.fn();
    auth.setAuthRuntimeHooks({ onAuthenticated, onUnauthenticated: async () => undefined });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, { user: { id: "u-1", email: "alice@example.com", role: "admin" } }),
    );

    const result = await auth.checkAuthSession({ fetchImpl: fetchMock });

    expect(result).toEqual({ status: "authenticated", email: "alice@example.com" });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://auth.alice.test/auth/me",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({
          Authorization: "Bearer tok_valid_123",
        }),
      }),
    );
    expect(onAuthenticated).toHaveBeenCalledOnce();
    expect(auth.isAuthSessionVerified()).toBe(true);
  });

  it("clears the stored token and disconnects runtime when GET /auth/me returns 401", async () => {
    settings.setAuthSession({ accessToken: "tok_expired_999", email: "alice@example.com" });
    const onAuthenticated = vi.fn();
    const onUnauthenticated = vi.fn(async () => undefined);
    auth.setAuthRuntimeHooks({ onAuthenticated, onUnauthenticated });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(401, { error: { code: "TOKEN_EXPIRED", message: "jwt expired" } }),
    );

    const result = await auth.checkAuthSession({ fetchImpl: fetchMock });

    expect(result).toEqual({ status: "unauthenticated" });
    expect(settings.getAuthSession()).toBeNull();
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(onUnauthenticated).toHaveBeenCalledOnce();
    expect(auth.isAuthSessionVerified()).toBe(false);

    // Persisted file must no longer hold token or email after restart.
    await loadFreshModules();
    expect(settings.getAuthSession()).toBeNull();
  });

  it("returns network_error on GET /auth/me network failure and preserves the stored token", async () => {
    settings.setAuthSession({ accessToken: "tok_offline_keep", email: "alice@example.com" });
    const onAuthenticated = vi.fn();
    const onUnauthenticated = vi.fn(async () => undefined);
    auth.setAuthRuntimeHooks({ onAuthenticated, onUnauthenticated });

    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError("fetch failed");
    });

    const result = await auth.checkAuthSession({ fetchImpl: fetchMock });

    expect(result.status).toBe("network_error");
    if (result.status === "network_error") {
      expect(result.message).toMatch(/connection|network|server/i);
      expect(result.message).not.toContain("tok_offline_keep");
    }
    expect(settings.getAuthSession()).toEqual({
      accessToken: "tok_offline_keep",
      email: "alice@example.com",
    });
    expect(onAuthenticated).not.toHaveBeenCalled();
    expect(onUnauthenticated).not.toHaveBeenCalled();

    // Still on disk after restart so Retry can recover once back online.
    await loadFreshModules();
    expect(settings.getAuthSession()).toEqual({
      accessToken: "tok_offline_keep",
      email: "alice@example.com",
    });
  });

  it("returns a readable error on login 401 and persists nothing", async () => {
    const onAuthenticated = vi.fn();
    auth.setAuthRuntimeHooks({ onAuthenticated, onUnauthenticated: async () => undefined });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(401, { error: { code: "INVALID_CREDENTIALS", message: "Raw backend error" } }),
    );

    const result = await auth.authLogin(
      { email: "alice@example.com", password: "wrong-password-123" },
      { fetchImpl: fetchMock },
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toBe("Invalid email or password.");
      expect(result.message).not.toContain("401");
      expect(result.message).not.toContain("INVALID_CREDENTIALS");
      expect(result.message).not.toContain("wrong-password-123");
    }
    expect(settings.getAuthSession()).toBeNull();
    expect(existsSync(settingsFilePath())).toBe(false);
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("maps 402/403, 429, 500, and network failures to readable login errors", async () => {
    const cases: Array<[() => Promise<Response>, RegExp]> = [
      [async () => jsonResponse(402, { error: { code: "NO_SUB" } }), /does not have access/i],
      [async () => jsonResponse(403, { error: { code: "FORBIDDEN" } }), /does not have access/i],
      [async () => jsonResponse(429, { error: { code: "RATE_LIMIT" } }), /too many/i],
      [async () => jsonResponse(503, { error: { code: "DOWN" } }), /unavailable/i],
      [async () => { throw new TypeError("fetch failed"); }, /connection|network/i],
    ];

    for (const [responder, pattern] of cases) {
      const result = await auth.authLogin(
        { email: "alice@example.com", password: "secret-password" },
        { fetchImpl: vi.fn<typeof fetch>(responder) },
      );
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.message).toMatch(pattern);
        expect(result.message).not.toContain("{");
        expect(result.message).not.toContain("secret-password");
      }
      expect(settings.getAuthSession()).toBeNull();
    }
  });

  it("persists only encrypted accessToken and email on login 200 and starts runtime", async () => {
    const onAuthenticated = vi.fn();
    auth.setAuthRuntimeHooks({ onAuthenticated, onUnauthenticated: async () => undefined });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, {
        accessToken: "jwt.secret.token",
        user: { id: "user-42", email: "alice@example.com", plan: "pro" },
      }),
    );

    const result = await auth.authLogin(
      { email: "alice@example.com", password: "MySuperSecretPassword!" },
      { fetchImpl: fetchMock },
    );

    expect(result).toEqual({ ok: true, email: "alice@example.com" });
    expect(onAuthenticated).toHaveBeenCalledOnce();
    expect(auth.isAuthSessionVerified()).toBe(true);

    // Inspect raw settings.json: token is encrypted, only email + encrypted token stored.
    const rawText = readFileSync(settingsFilePath(), "utf8");
    expect(rawText).not.toContain("jwt.secret.token");
    expect(rawText).not.toContain("MySuperSecretPassword!");
    expect(rawText).not.toContain("user-42");
    expect(rawText).not.toContain("pro");

    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    expect(Object.keys(parsed).sort()).toEqual(["authAccessToken", "authEmail"]);
    expect(parsed.authEmail).toBe("alice@example.com");

    // Survives restart.
    await loadFreshModules();
    expect(settings.getAuthSession()).toEqual({
      accessToken: "jwt.secret.token",
      email: "alice@example.com",
    });
  });

  it("keeps the session in memory and warns in one line if persisting to disk fails", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    // Create a file at `userData` so mkdirSync/writeFileSync for `userData/settings.json` fails.
    writeFileSync(userData, "not-a-directory");

    const onAuthenticated = vi.fn();
    auth.setAuthRuntimeHooks({ onAuthenticated, onUnauthenticated: async () => undefined });

    const fetchMock = vi.fn<typeof fetch>(async () =>
      jsonResponse(200, {
        accessToken: "tok_mem_only_555",
        user: { id: "u-1", email: "mem@example.com" },
      }),
    );

    const result = await auth.authLogin(
      { email: "mem@example.com", password: "DiskErrorPassword!" },
      { fetchImpl: fetchMock },
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.email).toBe("mem@example.com");
      expect(result.persistenceWarning).toBeTruthy();
      expect(result.persistenceWarning).not.toContain("\n");
      expect(result.persistenceWarning).not.toContain("tok_mem_only_555");
      expect(result.persistenceWarning).not.toContain("DiskErrorPassword!");
    }
    expect(settings.getAuthSession()).toEqual({
      accessToken: "tok_mem_only_555",
      email: "mem@example.com",
    });
    expect(warnSpy).toHaveBeenCalledOnce();
    const warnOutput = warnSpy.mock.calls.flat().join(" ");
    expect(warnOutput).not.toContain("tok_mem_only_555");
    expect(warnOutput).not.toContain("DiskErrorPassword!");
  });

  it("clears local token, disconnects runtime, and calls POST /auth/logout without blocking on failure", async () => {
    settings.setAuthSession({ accessToken: "tok_logout_777", email: "alice@example.com" });
    const onUnauthenticated = vi.fn(async () => undefined);
    auth.setAuthRuntimeHooks({ onAuthenticated: vi.fn(), onUnauthenticated });

    const fetchMock = vi.fn<typeof fetch>(async () => {
      throw new TypeError("network down during logout");
    });

    await expect(auth.authLogout({ fetchImpl: fetchMock })).resolves.toBeUndefined();

    expect(settings.getAuthSession()).toBeNull();
    expect(onUnauthenticated).toHaveBeenCalledOnce();
    expect(auth.isAuthSessionVerified()).toBe(false);
    expect(fetchMock).toHaveBeenCalledWith(
      "https://auth.alice.test/auth/logout",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer tok_logout_777",
        }),
      }),
    );
  });

  it("redacts Bearer tokens, JWTs, JSON secret fields, and active session tokens", () => {
    settings.setAuthSession({ accessToken: "tok_super_secret_value", email: "alice@example.com" });
    const sample =
      'Failed Authorization: Bearer abc.def.ghi with {"accessToken":"secret123","password":"pw"} and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123 and tok_super_secret_value';
    const redacted = auth.redactAuthSecrets(sample, ["pw-extra-secret"]);
    expect(redacted).not.toContain("abc.def.ghi");
    expect(redacted).not.toContain("secret123");
    expect(redacted).not.toContain("signature123");
    expect(redacted).not.toContain("tok_super_secret_value");
    expect(redacted).toContain("[REDACTED]");
  });
});
