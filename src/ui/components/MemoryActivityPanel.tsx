import { useEffect, useMemo, useState } from "react";
import { resolveEffectiveDark, systemPrefersDark } from "../lib/appearance";
import {
  buildActivityGrid,
  formatActivityRelativeTime,
  formatActivityTooltip,
  groupCommitsByDay,
  type ActivityCell,
  type ActivityLevel,
} from "../lib/memory-activity";
import { REGION_STYLES } from "../lib/memory-graph";
import { useAppStore } from "../store";
import type { MemoryActivityCommit } from "../types";

const api = window.bridge;

const CELL_BG_BY_LEVEL: Record<ActivityLevel, string> = {
  0: "color-mix(in srgb, var(--color-ink-900) 7%, var(--color-surface))",
  1: "color-mix(in srgb, var(--color-accent) 28%, var(--color-surface))",
  2: "color-mix(in srgb, var(--color-accent) 52%, var(--color-surface))",
  3: "color-mix(in srgb, var(--color-accent) 76%, var(--color-surface))",
  4: "var(--color-accent)",
};

const WEEKDAY_LABELS: Record<number, string> = {
  0: "Mon",
  2: "Wed",
  4: "Fri",
};

type DiffState =
  | { status: "loading" }
  | { status: "ready"; diff: string }
  | { status: "error"; message: string };

function useIsDarkTheme(): boolean {
  const theme = useAppStore((state) => state.appearancePreferences.theme);
  const [sysDark, setSysDark] = useState(() => systemPrefersDark());

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => setSysDark(media.matches);
    onChange();
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  return resolveEffectiveDark(theme, sysDark);
}

function CommitDiffView({ state }: { state: DiffState }) {
  if (state.status === "loading") {
    return (
      <div className="mt-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
        Loading diff…
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div
        role="alert"
        className="mt-1.5 rounded-lg border border-error/25 bg-error-light/50 px-3 py-2 text-xs text-error"
      >
        Could not load diff: {state.message}
      </div>
    );
  }
  const text = state.diff.trimEnd();
  if (!text) {
    return (
      <div className="mt-1.5 rounded-lg border border-border bg-surface px-3 py-2 text-xs text-muted">
        No diff content recorded for this commit.
      </div>
    );
  }
  const lines = text.split("\n");
  return (
    <pre
      data-testid="memory-commit-diff"
      className="mt-1.5 max-h-56 overflow-auto rounded-lg border border-border bg-surface p-2.5 font-mono text-[11px] leading-relaxed select-text"
    >
      {lines.map((line, index) => {
        let cls = "text-ink-700";
        if (line.startsWith("+++") || line.startsWith("---")) {
          cls = "text-muted";
        } else if (line.startsWith("+")) {
          cls = "text-success bg-success-light/40";
        } else if (line.startsWith("-")) {
          cls = "text-error bg-error-light/40";
        } else if (line.startsWith("@@")) {
          cls = "text-accent";
        }
        return (
          <span key={index} className={`block whitespace-pre ${cls}`}>
            {line || " "}
          </span>
        );
      })}
    </pre>
  );
}

export function MemoryActivityPanel({
  agentId,
  commits,
  loading,
  error,
}: {
  agentId: string | undefined;
  commits: MemoryActivityCommit[];
  loading: boolean;
  error: string | null;
}) {
  const isDark = useIsDarkTheme();
  const palette = REGION_STYLES[isDark ? "dark" : "light"];

  const grid = useMemo(() => buildActivityGrid(commits), [commits]);
  const dayGroups = useMemo(() => groupCommitsByDay(commits), [commits]);

  const [activeCell, setActiveCell] = useState<ActivityCell | null>(null);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [diffsBySha, setDiffsBySha] = useState<Record<string, DiffState>>({});

  const selectCommit = (sha: string) => {
    if (selectedSha === sha) {
      setSelectedSha(null);
      return;
    }
    setSelectedSha(sha);
    if (!agentId) {
      setDiffsBySha((prev) => ({
        ...prev,
        [sha]: { status: "error", message: "No agent selected." },
      }));
      return;
    }
    const existing = diffsBySha[sha];
    if (existing && (existing.status === "ready" || existing.status === "loading")) return;

    setDiffsBySha((prev) => ({ ...prev, [sha]: { status: "loading" } }));
    api
      .readMemoryCommitDiff(agentId, sha)
      .then((diff) => {
        setDiffsBySha((prev) => ({ ...prev, [sha]: { status: "ready", diff } }));
      })
      .catch((failure: unknown) => {
        const message = failure instanceof Error ? failure.message : String(failure);
        setDiffsBySha((prev) => ({ ...prev, [sha]: { status: "error", message } }));
      });
  };

  const isRangeEmpty = grid.totalChanges === 0;

  return (
    <aside
      aria-label="Memory activity"
      className="flex w-[412px] shrink-0 flex-col gap-3 overflow-hidden border-l border-border bg-surface p-3 min-h-0"
    >
      {/* CARD A — Memory activity */}
      <section className="shrink-0 rounded-xl border border-border bg-surface-secondary p-3.5">
        <div className="flex min-h-5 items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-ink-900">Memory activity</h2>
          {activeCell && (
            <div
              role="tooltip"
              data-testid="memory-activity-tooltip"
              className="whitespace-nowrap rounded-md border border-border bg-surface px-2 py-0.5 text-[11px] font-medium text-ink-900 shadow-soft"
            >
              {formatActivityTooltip(activeCell)}
            </div>
          )}
        </div>
        <p data-testid="memory-activity-summary" className="mt-0.5 text-xs text-muted">
          {grid.totalChanges} recorded {grid.totalChanges === 1 ? "change" : "changes"} ·{" "}
          {grid.dreamCount} {grid.dreamCount === 1 ? "dream" : "dreams"} in the last 6 months
        </p>

        <div className="relative mt-3">
          {/* Month labels row */}
          <div className="mb-1 flex items-center pl-[26px]">
            <div className="relative h-3.5 w-[336px]">
              {grid.monthLabels.map((month) => (
                <span
                  key={`${month.label}-${month.weekIndex}`}
                  className="absolute top-0 text-[9.5px] leading-none text-muted"
                  style={{ left: `${month.weekIndex * 13}px` }}
                >
                  {month.label}
                </span>
              ))}
            </div>
          </div>

          {/* 26-week × 7-day grid */}
          <div
            data-testid="memory-activity-grid"
            className={`flex items-start gap-1.5 transition-opacity ${isRangeEmpty ? "opacity-40" : ""}`}
          >
            {/* Mon / Wed / Fri axis */}
            <div className="flex w-5 shrink-0 flex-col gap-[2px]">
              {Array.from({ length: 7 }, (_, day) => (
                <span
                  key={day}
                  className="flex h-[11px] items-center text-[9.5px] leading-none text-muted"
                >
                  {WEEKDAY_LABELS[day] ?? ""}
                </span>
              ))}
            </div>

            {/* Week columns */}
            <div className="flex gap-[2px]">
              {grid.weeks.map((week, weekIdx) => (
                <div key={weekIdx} className="flex flex-col gap-[2px]">
                  {week.map((cell) =>
                    cell.isFuture ? (
                      <span
                        key={cell.dateKey}
                        aria-hidden="true"
                        className="block h-[11px] w-[11px]"
                      />
                    ) : (
                      <button
                        key={cell.dateKey}
                        type="button"
                        data-date={cell.dateKey}
                        data-count={cell.count}
                        aria-label={formatActivityTooltip(cell)}
                        onMouseEnter={() => setActiveCell(cell)}
                        onMouseLeave={() =>
                          setActiveCell((curr) => (curr?.dateKey === cell.dateKey ? null : curr))
                        }
                        onFocus={() => setActiveCell(cell)}
                        onBlur={() =>
                          setActiveCell((curr) => (curr?.dateKey === cell.dateKey ? null : curr))
                        }
                        className={`block h-[11px] w-[11px] rounded-[3px] border-0 p-0 transition-transform focus-visible:scale-125 ${
                          activeCell?.dateKey === cell.dateKey ? "ring-1 ring-ink-700/70" : ""
                        }`}
                        style={{ backgroundColor: CELL_BG_BY_LEVEL[cell.level] }}
                      />
                    ),
                  )}
                </div>
              ))}
            </div>
          </div>

          {isRangeEmpty && (
            <p className="mt-2.5 text-xs text-muted">
              {loading
                ? "Loading memory activity…"
                : error
                  ? error
                  : "No recorded changes in the last 6 months."}
            </p>
          )}
        </div>

        {/* Less -> More legend */}
        <div className="mt-3 flex items-center justify-between text-[11px] text-muted">
          <div className="flex items-center gap-1.5">
            <span>Less</span>
            <div className="flex items-center gap-[2px]" aria-hidden="true">
              {([0, 1, 2, 3, 4] as const).map((level) => (
                <span
                  key={level}
                  className="block h-[11px] w-[11px] rounded-[3px]"
                  style={{ backgroundColor: CELL_BG_BY_LEVEL[level] }}
                />
              ))}
            </div>
            <span>More</span>
          </div>
          <span className="text-[10px] text-muted/80">{grid.coveredDays} days</span>
        </div>
      </section>

      {/* CARD B — Recent changes */}
      <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-surface-secondary">
        <div className="shrink-0 border-b border-border/70 px-3.5 py-2.5">
          <h2 className="text-sm font-semibold text-ink-900">Recent changes</h2>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {error ? (
            <p className="px-2 py-3 text-xs text-error" role="alert">
              {error}
            </p>
          ) : loading && commits.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">Loading recent changes…</p>
          ) : dayGroups.length === 0 ? (
            <p className="px-2 py-3 text-xs text-muted">No recorded changes yet.</p>
          ) : (
            <div className="flex flex-col gap-3">
              {dayGroups.map((group) => (
                <div key={group.dateKey}>
                  <div className="px-2 pb-1 text-[11px] font-medium text-muted">{group.label}</div>
                  <div className="flex flex-col gap-0.5">
                    {group.commits.map((commit) => {
                      const isSelected = selectedSha === commit.sha;
                      const barColor = palette[commit.region].color;
                      const diffState = diffsBySha[commit.sha];
                      return (
                        <div key={commit.sha} className="flex flex-col">
                          <button
                            type="button"
                            data-sha={commit.sha}
                            data-region={commit.region}
                            aria-expanded={isSelected}
                            onClick={() => selectCommit(commit.sha)}
                            className={`flex w-full items-stretch gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
                              isSelected ? "bg-ink-900/8" : "hover:bg-ink-900/5"
                            }`}
                          >
                            <span
                              aria-hidden="true"
                              className="my-0.5 w-[3px] shrink-0 rounded-full"
                              style={{ backgroundColor: barColor }}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="line-clamp-2 block text-[13px] leading-snug text-ink-900">
                                {commit.message}
                              </span>
                              <span className="mt-0.5 block truncate text-[11px] text-muted">
                                {formatActivityRelativeTime(commit.timestamp)}
                                {commit.author_name ? ` · ${commit.author_name}` : ""}
                              </span>
                            </span>
                          </button>
                          {isSelected && diffState && (
                            <div className="px-2 pb-1.5">
                              <CommitDiffView state={diffState} />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </aside>
  );
}
