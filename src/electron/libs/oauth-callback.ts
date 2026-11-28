import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

const DEFAULT_TIMEOUT_MS = 5 * 60_000;

const SUCCESS_HTML = [
  "<!doctype html><meta charset=\"utf-8\">",
  "<title>Signed in</title>",
  "<body style=\"margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#121817;color:#d6d6d6;font:16px/1.5 ui-sans-serif,system-ui,sans-serif\">",
  "  <p>Signed in. You can close this tab and go back to Alice Desktop.</p>",
  "</body>",
].join("\n");

const FAILURE_HTML = [
  "<!doctype html><meta charset=\"utf-8\">",
  "<title>Sign-in failed</title>",
  "<body style=\"margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#121817;color:#d6d6d6;font:16px/1.5 ui-sans-serif,system-ui,sans-serif\">",
  "  <p>Sign-in did not complete. You can close this tab and go back to Alice Desktop.</p>",
  "</body>",
].join("\n");

export type CallbackResult = {
  ok: boolean;
  params: Record<string, string>;
  error?: string;
};

export type CallbackServer = {
  url: string;
  port: number;
  waitForResult: (timeoutMs?: number) => Promise<CallbackResult>;
  abort: () => void;
  close: () => Promise<void>;
};

function closeServer(server: Server): Promise<void> {
  if (!server.listening) return Promise.resolve();
  return new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve());
  });
}

function parseQueryParams(searchParams: URLSearchParams): Record<string, string> {
  const params: Record<string, string> = {};
  for (const [key, value] of searchParams.entries()) {
    params[key] = value;
  }
  return params;
}

/**
 * Start a loopback-only HTTP server on `127.0.0.1:0` to receive a single OAuth callback
 * on `GET /callback`. Always shuts down in `waitForResult`'s `finally` block.
 */
export async function startCallbackServer(): Promise<CallbackServer> {
  let settled = false;
  let resolveWait: ((result: CallbackResult) => void) | null = null;
  let rejectWait: ((error: Error) => void) | null = null;
  let activeTimer: NodeJS.Timeout | null = null;
  let pendingResult: CallbackResult | null = null;

  const handleRequest = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.method !== "GET" || !req.url) {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      res.end("Not found");
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(req.url, "http://127.0.0.1");
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      res.end("Not found");
      return;
    }

    if (parsed.pathname !== "/callback") {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8", Connection: "close" });
      res.end("Not found");
      return;
    }

    const params = parseQueryParams(parsed.searchParams);
    const errorParam = parsed.searchParams.get("error")?.trim();
    const ok = !errorParam;

    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      Connection: "close",
    });
    res.end(ok ? SUCCESS_HTML : FAILURE_HTML);

    const result: CallbackResult = ok
      ? { ok: true, params }
      : { ok: false, params, error: "Authorization did not complete." };

    if (!settled) {
      settled = true;
      if (activeTimer) {
        clearTimeout(activeTimer);
        activeTimer = null;
      }
      if (resolveWait) resolveWait(result);
      else pendingResult = result;
    }
  };

  const server = createServer(handleRequest);

  await new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => {
      server.off("listening", onListening);
      reject(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolve();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(0, "127.0.0.1");
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    await closeServer(server);
    throw new Error("Callback server failed to bind a loopback port.");
  }

  const port = address.port;
  const url = `http://127.0.0.1:${port}/callback`;

  const close = async (): Promise<void> => {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    await closeServer(server);
  };

  const abort = (): void => {
    if (settled) return;
    settled = true;
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    rejectWait?.(new Error("Sign-in cancelled."));
    void closeServer(server);
  };

  const waitForResult = async (timeoutMs = DEFAULT_TIMEOUT_MS): Promise<CallbackResult> => {
    try {
      if (pendingResult) return pendingResult;
      if (settled) throw new Error("Sign-in cancelled.");

      return await new Promise<CallbackResult>((resolve, reject) => {
        resolveWait = resolve;
        rejectWait = reject;
        activeTimer = setTimeout(() => {
          if (settled) return;
          settled = true;
          reject(new Error("Timed out waiting for sign-in to complete."));
        }, timeoutMs);
        activeTimer.unref?.();
      });
    } finally {
      await close();
    }
  };

  return { url, port, waitForResult, abort, close };
}
