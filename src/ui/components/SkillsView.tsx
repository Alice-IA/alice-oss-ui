import { useEffect, useMemo, useState } from "react";
import MDContent from "../render/markdown";
import { cloudOnlyMessage, selectIsCloudOnly, useAppStore } from "../store";
import type { AvailableSkill, InstalledSkill, SkillSource } from "../types";
import { RefreshIcon, Spinner } from "./icons";

const SOURCE_ORDER: SkillSource[] = ["bundled", "global", "agent", "project"];

const SOURCE_LABELS: Record<SkillSource, string> = {
  bundled: "Bundled",
  global: "Global",
  agent: "Agent",
  project: "Project",
};

function stripFrontmatter(content: string): string {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return content;
  const closeIdx = normalized.indexOf("\n---", 4);
  if (closeIdx === -1) return content;
  const afterClose = normalized.slice(closeIdx + 4);
  if (afterClose !== "" && !afterClose.startsWith("\n")) return content;
  return afterClose.replace(/^\n+/, "");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function SkillsView() {
  const agent = useAppStore((state) => state.agents.find((item) => item.id === state.agentId));
  const agentId = agent?.id;
  const isCloudOnly = useAppStore(selectIsCloudOnly);
  const installedSkills = useAppStore((state) => state.installedSkills);
  const availableSkills = useAppStore((state) => state.skills);
  const loading = useAppStore((state) => state.skillsLoading);
  const error = useAppStore((state) => state.skillsError);
  const loadSkills = useAppStore((state) => state.loadSkills);
  const deleteInstalledSkill = useAppStore((state) => state.deleteInstalledSkill);
  const enableSkill = useAppStore((state) => state.enableSkill);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<{
    path: string;
    content: string | null;
    error: string | null;
  } | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const selectedSkill: InstalledSkill | undefined =
    installedSkills.find((item) => item.path === selectedPath) ?? installedSkills[0];
  const activePath = selectedSkill?.path ?? null;

  useEffect(() => {
    if (!agentId || !activePath || isCloudOnly) return;
    let cancelled = false;
    window.bridge
      .readMemoryFile(agentId, activePath)
      .then((raw) => {
        if (!cancelled) setLoaded({ path: activePath, content: raw, error: null });
      })
      .catch((failure: unknown) => {
        if (!cancelled) {
          setLoaded({ path: activePath, content: null, error: errorMessage(failure) });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, activePath, isCloudOnly]);

  const currentLoaded = activePath && loaded?.path === activePath ? loaded : null;
  const contentLoading = Boolean(agentId && activePath && !isCloudOnly && !currentLoaded);
  const contentError = currentLoaded?.error ?? null;
  const skillContent = currentLoaded?.content ?? null;

  const groupedAvailable = useMemo(() => {
    if (availableSkills.length === 0) return [];
    const bySource = new Map<SkillSource, AvailableSkill[]>();
    for (const source of SOURCE_ORDER) bySource.set(source, []);
    for (const skill of availableSkills) bySource.get(skill.source)?.push(skill);
    return SOURCE_ORDER.map((source) => ({
      source,
      label: SOURCE_LABELS[source],
      items: bySource.get(source) ?? [],
    })).filter((group) => group.items.length > 0);
  }, [availableSkills]);

  const handleDelete = async (skill: InstalledSkill) => {
    setBusyKey(`delete:${skill.path}`);
    try {
      await deleteInstalledSkill(skill.path);
      setSelectedPath(null);
      setConfirmingDelete(false);
    } catch {
      // skillsError is populated in the store
    } finally {
      setBusyKey(null);
    }
  };

  const handleEnable = async (skill: AvailableSkill) => {
    setBusyKey(`enable:${skill.id}`);
    try {
      await enableSkill(skill.path);
    } catch {
      // skillsError is populated in the store
    } finally {
      setBusyKey(null);
    }
  };

  const bodyMarkdown = skillContent !== null ? stripFrontmatter(skillContent) : "";

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        <span className="truncate text-sm font-medium text-ink-700">
          {agent ? `${agent.name}'s skills` : "Skills"}
        </span>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-64 shrink-0 flex-col border-r border-border">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5">
            <span className="text-xs font-medium uppercase tracking-wider text-muted">
              Installed ({installedSkills.length})
            </span>
            <button
              type="button"
              disabled={loading || busyKey !== null || isCloudOnly}
              onClick={() => void loadSkills()}
              aria-label="Refresh skills"
              title="Refresh"
              className="rounded-lg p-1.5 text-muted transition-colors hover:bg-ink-900/8 hover:text-ink-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {loading ? <Spinner className="h-4 w-4" /> : <RefreshIcon className="h-4 w-4" />}
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-3">
            {installedSkills.length > 0 && (
              <div className="flex flex-col gap-0.5">
                {installedSkills.map((skill) => {
                  const isSelected = selectedSkill?.path === skill.path;
                  return (
                    <button
                      key={skill.path}
                      type="button"
                      onClick={() => {
                        setSelectedPath(skill.path);
                        setConfirmingDelete(false);
                      }}
                      title={skill.description || skill.path}
                      className={`rounded-lg px-2.5 py-2 text-left transition-colors ${isSelected ? "bg-ink-900/8 text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
                    >
                      <span className="block truncate text-sm font-medium text-ink-900">
                        {skill.name}
                      </span>
                      {skill.description && (
                        <span className="mt-0.5 block truncate text-xs text-muted">
                          {skill.description}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {groupedAvailable.length > 0 && (
              <div className="mt-4 border-t border-border pt-3">
                <div className="px-2 pb-2 text-[11px] font-medium uppercase tracking-wider text-muted">
                  Available to install
                </div>
                <div className="grid gap-3">
                  {groupedAvailable.map((group) => (
                    <div key={group.source} className="grid gap-1">
                      <div className="px-2 text-[11px] font-medium text-ink-700">
                        {group.label}
                      </div>
                      {group.items.map((skill) => (
                        <div
                          key={skill.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-border px-2.5 py-2"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-medium text-ink-900">
                                {skill.name}
                              </span>
                              <span className="shrink-0 rounded-full bg-surface-tertiary px-1.5 py-0.5 text-[10px] text-muted">
                                {skill.source}
                              </span>
                            </div>
                            {skill.description && (
                              <p className="mt-0.5 truncate text-[11px] text-muted">
                                {skill.description}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            disabled={busyKey !== null}
                            onClick={() => void handleEnable(skill)}
                            className="button-secondary shrink-0 px-2.5 py-1 text-[11px]"
                          >
                            {busyKey === `enable:${skill.id}` ? "Enabling…" : "Enable"}
                          </button>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          {isCloudOnly ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <h2 className="text-lg font-semibold text-ink-900">App server required</h2>
              <p className="mt-2 max-w-md text-sm text-muted">{cloudOnlyMessage("Skills")}</p>
            </div>
          ) : error ? (
            <div className="p-6 text-sm text-error" role="alert">
              {error}
            </div>
          ) : loading && installedSkills.length === 0 ? (
            <div className="flex flex-1 items-center justify-center">
              <Spinner className="h-5 w-5 text-muted" />
            </div>
          ) : !selectedSkill ? (
            <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
              <h2 className="text-lg font-semibold text-ink-900">No skills installed</h2>
              <p className="mt-2 max-w-sm text-sm text-muted">
                No skills found in this agent&apos;s memory.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-2 border-b border-border px-5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-semibold text-ink-900">
                    {selectedSkill.name}
                  </div>
                  <div className="truncate font-mono text-xs text-muted">
                    {selectedSkill.path}
                  </div>
                </div>
                {confirmingDelete ? (
                  <>
                    <button
                      type="button"
                      className="button-secondary text-error"
                      disabled={busyKey !== null}
                      onClick={() => void handleDelete(selectedSkill)}
                    >
                      {busyKey === `delete:${selectedSkill.path}` ? "Deleting…" : "Confirm delete"}
                    </button>
                    <button
                      type="button"
                      className="button-secondary"
                      disabled={busyKey !== null}
                      onClick={() => setConfirmingDelete(false)}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="button-secondary"
                    disabled={busyKey !== null}
                    onClick={() => setConfirmingDelete(true)}
                  >
                    Delete
                  </button>
                )}
              </div>

              <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-5">
                {contentError ? (
                  <p className="text-sm text-error" role="alert">
                    {contentError}
                  </p>
                ) : contentLoading ? (
                  <div className="flex justify-center py-10">
                    <Spinner className="h-5 w-5 text-muted" />
                  </div>
                ) : (
                  <div className="mx-auto w-full max-w-3xl">
                    {selectedSkill.description && (
                      <p className="mb-4 rounded-xl border border-border bg-surface-secondary px-3.5 py-2.5 text-sm text-ink-700">
                        {selectedSkill.description}
                      </p>
                    )}
                    {bodyMarkdown.trim() ? (
                      <MDContent text={bodyMarkdown} />
                    ) : (
                      <p className="text-sm text-muted">This skill file has no additional instructions.</p>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
