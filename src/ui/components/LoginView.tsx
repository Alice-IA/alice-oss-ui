import { useEffect, useRef, useState, type FormEvent } from "react";
import { useAppStore } from "../store";
import { Spinner } from "./icons";

export function AuthCheckingView() {
  return (
    <main
      role="status"
      aria-busy="true"
      className="flex flex-1 flex-col items-center justify-center bg-surface px-6 text-ink-900"
    >
      <div className="app-drag fixed inset-x-0 top-0 h-10" />
      <div className="flex flex-col items-center gap-3">
        <Spinner className="h-5 w-5 text-muted" />
        <p className="text-sm text-muted">Checking session…</p>
      </div>
    </main>
  );
}

export function AuthRetryView({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-surface px-6 text-ink-900">
      <div className="app-drag fixed inset-x-0 top-0 h-10" />
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-card">
        <h1 className="text-base font-semibold text-ink-900">Unable to verify session</h1>
        <p
          role="alert"
          className="mt-3 rounded-xl border border-error/20 bg-error-light px-3.5 py-2.5 text-xs text-error"
        >
          {message}
        </p>
        <p className="mt-3 text-xs text-muted">
          Your session is still saved on this device. Reconnect to the network and try again.
        </p>
        <div className="mt-5 flex justify-end">
          <button type="button" className="button-primary w-full py-2" onClick={onRetry}>
            Retry
          </button>
        </div>
      </div>
    </main>
  );
}

export function LoginView() {
  const login = useAppStore((state) => state.login);
  const [email, setEmail] = useState("");
  // Keep only a boolean in React state so the password string never enters
  // React state or serialized store state.
  const [hasPassword, setHasPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (passwordRef.current) passwordRef.current.value = "";
    };
  }, []);

  const canSubmit = email.trim().length > 0 && hasPassword && !submitting;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedEmail = email.trim();
    const password = passwordRef.current?.value ?? "";
    if (!trimmedEmail || !password || submitting) return;

    setSubmitting(true);
    setError(null);
    const result = await login(trimmedEmail, password);
    if (result.ok) {
      if (passwordRef.current) passwordRef.current.value = "";
      return;
    }
    setError(result.message);
    setSubmitting(false);
  };

  return (
    <main className="flex flex-1 flex-col items-center justify-center bg-surface px-6 text-ink-900">
      <div className="app-drag fixed inset-x-0 top-0 h-10" />
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-card">
        <h1 className="text-lg font-semibold text-ink-900">Sign in to Alice</h1>
        <p className="mt-1 text-sm text-muted">
          Enter your email and password to continue.
        </p>

        <form
          className="mt-5 grid gap-4"
          aria-busy={submitting}
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
        >
          <label className="grid gap-1.5" htmlFor="login-email">
            <span className="text-xs font-medium text-ink-700">Email</span>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              autoFocus
              required
              disabled={submitting}
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                if (error) setError(null);
              }}
              placeholder="you@example.com"
              className="field"
            />
          </label>

          <label className="grid gap-1.5" htmlFor="login-password">
            <span className="text-xs font-medium text-ink-700">Password</span>
            <input
              id="login-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              disabled={submitting}
              ref={passwordRef}
              onChange={(event) => {
                setHasPassword(event.target.value.length > 0);
                if (error) setError(null);
              }}
              placeholder="Password"
              className="field"
            />
          </label>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-error/20 bg-error-light px-3.5 py-2.5 text-xs text-error"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            aria-busy={submitting}
            className="button-primary mt-1 w-full py-2"
          >
            {submitting && <Spinner className="h-3.5 w-3.5" />}
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </main>
  );
}
