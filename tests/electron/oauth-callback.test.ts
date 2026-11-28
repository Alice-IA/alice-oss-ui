import { afterEach, describe, expect, it } from "vitest";
import { startCallbackServer, type CallbackServer } from "../../src/electron/libs/oauth-callback";

describe("oauth-callback loopback server", () => {
  const openServers: CallbackServer[] = [];

  afterEach(async () => {
    while (openServers.length > 0) {
      await openServers.pop()?.close();
    }
  });

  it("handles GET /callback, resolves waitForResult, returns dark HTML, and closes the port", async () => {
    const server = await startCallbackServer();
    openServers.push(server);

    expect(server.url).toBe(`http://127.0.0.1:${server.port}/callback`);
    const waitPromise = server.waitForResult(10_000);

    // Non-/callback path returns 404 without resolving waitForResult
    const notFound = await fetch(`http://127.0.0.1:${server.port}/other`);
    expect(notFound.status).toBe(404);

    // Real GET to /callback with sample query parameters
    const res = await fetch(`${server.url}?code=sample-code&state=sample-state&secret_probe=do_not_echo`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("go back to Alice Desktop");
    expect(html).toContain("#121817");
    expect(html).not.toContain("do_not_echo");
    expect(html).not.toContain("sample-code");

    const result = await waitPromise;
    expect(result).toEqual({
      ok: true,
      params: { code: "sample-code", state: "sample-state", secret_probe: "do_not_echo" },
    });

    // Server must be closed after waitForResult finishes — second connect fails
    await expect(fetch(server.url)).rejects.toThrow();
  });

  it("renders a short failure message on error query param without echoing it", async () => {
    const server = await startCallbackServer();
    openServers.push(server);

    const waitPromise = server.waitForResult(10_000);
    const res = await fetch(`${server.url}?error=access_denied&error_description=raw_leak_probe`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Sign-in did not complete");
    expect(html).not.toContain("access_denied");
    expect(html).not.toContain("raw_leak_probe");

    const result = await waitPromise;
    expect(result.ok).toBe(false);
    expect(result.params.error).toBe("access_denied");
    await expect(fetch(server.url)).rejects.toThrow();
  });

  it("rejects waitForResult on abort and closes the port", async () => {
    const server = await startCallbackServer();
    openServers.push(server);

    const waitPromise = server.waitForResult(10_000);
    server.abort();
    await expect(waitPromise).rejects.toThrow("Sign-in cancelled.");
    await expect(fetch(server.url)).rejects.toThrow();
  });
});
