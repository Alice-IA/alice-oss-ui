import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  filterCollectionSkills,
  isCollectionSkillInstalled,
  skillInitial,
} from "../lib/skills";
import { cloudOnlyMessage, selectIsCloudOnly, useAppStore } from "../store";
import type { CollectionSkill, InstalledSkill } from "../types";
import { ChevronDownIcon, ChevronRightIcon, RefreshIcon, Spinner } from "./icons";

const ADDED_COLLAPSED_KEY = "skills:added-collapsed";
const COLLECTION_COLLAPSED_KEY = "skills:collection-collapsed";

function readStoredBoolean(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === "true") return true;
    if (raw === "false") return false;
  } catch {
    // Ignore storage errors
  }
  return fallback;
}

function writeStoredBoolean(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage errors
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

type PendingConflict = {
  url: string;
  skillName: string;
  origin: "github" | "collection";
};

function SkillRow({
  name,
  description,
  needsSetup,
  expanded,
  onToggleExpand,
  details,
  action,
}: {
  name: string;
  description: string;
  needsSetup?: boolean;
  expanded: boolean;
  onToggleExpand: () => void;
  details: ReactNode;
  action: ReactNode;
}) {
  return (
    <div className="min-w-0 w-full overflow-hidden rounded-xl border border-border bg-surface transition-colors hover:border-border-hover/60">
      <div className="flex min-w-0 items-center gap-3 px-3.5 py-2.5">
        <button
          type="button"
          onClick={onToggleExpand}
          aria-expanded={expanded}
          className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden text-left"
        >
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-surface-tertiary text-sm font-semibold text-ink-700"
          >
            {skillInitial(name)}
          </span>
          <span className="min-w-0 flex-1 overflow-hidden">
            <span className="flex min-w-0 items-center gap-2">
              <span className="min-w-0 truncate text-[14px] font-semibold text-ink-900">{name}</span>
              {needsSetup && (
                <span className="shrink-0 rounded bg-surface-tertiary px-1.5 py-0.5 text-[10px] font-medium text-muted">
                  needs setup
                </span>
              )}
            </span>
            {description && (
              <span className="mt-0.5 block min-w-0 truncate whitespace-nowrap overflow-hidden text-[12px] text-muted">
                {description}
              </span>
            )}
          </span>
          {expanded ? (
            <ChevronDownIcon className="h-4 w-4 shrink-0 text-muted" />
          ) : (
            <ChevronRightIcon className="h-4 w-4 shrink-0 text-muted" />
          )}
        </button>
        <div className="flex shrink-0 items-center gap-1.5">{action}</div>
      </div>

      {expanded && (
        <div className="min-w-0 break-words border-t border-border px-3.5 py-3 text-xs text-ink-700">
          {details}
        </div>
      )}
    </div>
  );
}

function InstallProgressBanner({
  progress,
  onCancel,
}: {
  progress: {
    phase: "fetching" | "writing";
    completed: number;
    total: number;
    skillName?: string;
  };
  onCancel: () => void;
}) {
  const label =
    progress.total > 0
      ? `Installing ${progress.completed} of ${progress.total} files…`
      : "Fetching skill files…";

  return (
    <div
      role="status"
      className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface-secondary px-3.5 py-2.5 text-xs text-ink-800"
    >
      <div className="flex min-w-0 items-center gap-2">
        <Spinner className="h-3.5 w-3.5 shrink-0 text-accent" />
        <span className="truncate">
          {progress.skillName ? `${progress.skillName}: ` : ""}
          {label}
        </span>
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="shrink-0 rounded-full border border-border px-3 py-1 text-xs font-medium text-ink-800 transition-colors hover:bg-surface-tertiary"
      >
        Cancel
      </button>
    </div>
  );
}

function ConflictPrompt({
  skillName,
  busy,
  onReplace,
  onCancel,
}: {
  skillName: string;
  busy: boolean;
  onReplace: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning-light px-3.5 py-2.5 text-xs text-ink-900"
    >
      <span>
        <strong className="font-semibold">{skillName}</strong> already exists. Replace it?
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onReplace}
          className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium text-ink-900 transition-colors hover:bg-surface-tertiary disabled:cursor-not-allowed disabled:opacity-50"
        >
          Replace
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="rounded-full border border-border px-3 py-1 text-xs font-medium text-ink-700 transition-colors hover:bg-surface-tertiary disabled:cursor-not-allowed disabled:opacity-50"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}

export function SkillsView() {
  const agent = useAppStore((state) => state.agents.find((item) => item.id === state.agentId));
  const agentId = agent?.id ?? null;
  const agentName = agent?.name ?? "this agent";
  const activeId = useAppStore((state) => state.activeId);
  const isCloudOnly = useAppStore(selectIsCloudOnly);

  const installedSkills = useAppStore((state) => state.installedSkills);
  const loading = useAppStore((state) => state.skillsLoading);
  const error = useAppStore((state) => state.skillsError);
  const loadSkills = useAppStore((state) => state.loadSkills);
  const deleteInstalledSkill = useAppStore((state) => state.deleteInstalledSkill);

  const skillCollection = useAppStore((state) => state.skillCollection);
  const collectionLoading = useAppStore((state) => state.skillCollectionLoading);
  const collectionError = useAppStore((state) => state.skillCollectionError);
  const loadSkillCollection = useAppStore((state) => state.loadSkillCollection);

  const installProgress = useAppStore((state) => state.skillInstallProgress);
  const installSkillFromGitHub = useAppStore((state) => state.installSkillFromGitHub);
  const cancelSkillInstall = useAppStore((state) => state.cancelSkillInstall);

  const openChat = useAppStore((state) => state.openChat);
  const send = useAppStore((state) => state.send);

  const [addedCollapsed, setAddedCollapsed] = useState(() =>
    readStoredBoolean(ADDED_COLLAPSED_KEY, false),
  );
  const [collectionCollapsed, setCollectionCollapsed] = useState(() =>
    readStoredBoolean(COLLECTION_COLLAPSED_KEY, true),
  );

  const [expandedInstalledPath, setExpandedInstalledPath] = useState<string | null>(null);
  const [confirmDeletePath, setConfirmDeletePath] = useState<string | null>(null);
  const [deletingPath, setDeletingPath] = useState<string | null>(null);

  const [githubUrl, setGithubUrl] = useState("");
  const [askPrompt, setAskPrompt] = useState("");
  const [installError, setInstallError] = useState<string | null>(null);
  const [pendingConflict, setPendingConflict] = useState<PendingConflict | null>(null);

  const [collectionSearch, setCollectionSearch] = useState("");
  const [expandedCollectionId, setExpandedCollectionId] = useState<string | null>(null);

  useEffect(() => {
    void loadSkillCollection(false);
  }, [loadSkillCollection]);

  const toggleAddedCollapsed = () => {
    setAddedCollapsed((prev) => {
      const next = !prev;
      writeStoredBoolean(ADDED_COLLAPSED_KEY, next);
      return next;
    });
  };

  const toggleCollectionCollapsed = () => {
    setCollectionCollapsed((prev) => {
      const next = !prev;
      writeStoredBoolean(COLLECTION_COLLAPSED_KEY, next);
      return next;
    });
  };

  const filteredCollection = useMemo(
    () => filterCollectionSkills(skillCollection, collectionSearch),
    [skillCollection, collectionSearch],
  );

  const isInstalling = installProgress !== null;

  const handleRemove = async (skill: InstalledSkill) => {
    setDeletingPath(skill.path);
    try {
      await deleteInstalledSkill(skill.path);
      if (expandedInstalledPath === skill.path) setExpandedInstalledPath(null);
      setConfirmDeletePath(null);
    } catch {
      // skillsError is populated in the store
    } finally {
      setDeletingPath(null);
    }
  };

  const runInstall = async (
    url: string,
    origin: "github" | "collection",
    overwrite = false,
  ) => {
    setInstallError(null);
    setPendingConflict(null);
    try {
      const result = await installSkillFromGitHub(url, { overwrite });
      if (result.status === "conflict") {
        setPendingConflict({ url, skillName: result.skillName, origin });
      } else if (result.status === "installed" && origin === "github") {
        setGithubUrl("");
      }
    } catch (failure) {
      setInstallError(errorMessage(failure));
    }
  };

  const handleGithubSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = githubUrl.trim();
    if (!trimmed || isInstalling || isCloudOnly || !agentId) return;
    void runInstall(trimmed, "github", false);
  };

  const handleAskSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = askPrompt.trim();
    if (!trimmed || !agentId) return;
    setAskPrompt("");
    openChat(activeId);
    void send(`Create a skill in my skills memory (skills/<name>/SKILL.md) for: ${trimmed}`);
  };

  const handleCollectionAdd = (item: CollectionSkill) => {
    if (isInstalling || isCloudOnly || !agentId) return;
    void runInstall(item.url, "collection", false);
  };

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        <span className="truncate text-sm font-medium text-ink-700">
          {agent ? `${agent.name}'s skills` : "Skills"}
        </span>
      </header>

      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto flex min-w-0 w-full max-w-3xl flex-col gap-8 px-6 pb-12 pt-6">
          <p className="text-sm leading-relaxed text-muted">
            Skills teach {agentName} how to do things, like reading PDFs or keeping an avatar.
            They&apos;re loaded only when needed, so adding one doesn&apos;t fill up the context.
          </p>

          {/* Task 1: Added skills */}
          <section className="grid min-w-0 grid-cols-1 gap-3">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <button
                type="button"
                onClick={toggleAddedCollapsed}
                aria-expanded={!addedCollapsed}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="text-sm font-semibold text-ink-900">Added skills</span>
                <span className="text-xs text-muted">{installedSkills.length}</span>
              </button>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={loading || isCloudOnly || !agentId}
                  onClick={() => void loadSkills()}
                  aria-label="Refresh added skills"
                  title="Refresh"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-ink-900/8 hover:text-ink-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {loading ? <Spinner className="h-3.5 w-3.5" /> : <RefreshIcon className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={toggleAddedCollapsed}
                  aria-label={addedCollapsed ? "Expand added skills" : "Collapse added skills"}
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-ink-900/8 hover:text-ink-800"
                >
                  {addedCollapsed ? (
                    <ChevronRightIcon className="h-4 w-4" />
                  ) : (
                    <ChevronDownIcon className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {!addedCollapsed && (
              <>
                {isCloudOnly ? (
                  <div className="rounded-xl border border-border bg-surface-secondary px-4 py-3 text-sm text-muted">
                    {cloudOnlyMessage("Skills")}
                  </div>
                ) : error ? (
                  <p className="break-words text-sm text-error" role="alert">
                    {error}
                  </p>
                ) : loading && installedSkills.length === 0 ? (
                  <div className="flex justify-center py-6">
                    <Spinner className="h-5 w-5 text-muted" />
                  </div>
                ) : installedSkills.length === 0 ? (
                  <p className="rounded-xl border border-border px-4 py-3 text-sm text-muted">
                    No skills added yet. Add one from the collection below.
                  </p>
                ) : (
                  <div className="flex min-w-0 flex-col gap-2">
                    {installedSkills.map((skill) => {
                      const isExpanded = expandedInstalledPath === skill.path;
                      const isConfirming = confirmDeletePath === skill.path;
                      const isDeleting = deletingPath === skill.path;
                      const fileCount = skill.fileCount ?? 1;

                      return (
                        <SkillRow
                          key={skill.path}
                          name={skill.name}
                          description={skill.description}
                          needsSetup={skill.needsSetup}
                          expanded={isExpanded}
                          onToggleExpand={() =>
                            setExpandedInstalledPath((prev) =>
                              prev === skill.path ? null : skill.path,
                            )
                          }
                          details={
                            <>
                              <p className="whitespace-pre-wrap break-words leading-relaxed text-ink-700">
                                {skill.description || "No description provided."}
                              </p>
                              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-muted">
                                <span>
                                  {fileCount} {fileCount === 1 ? "file" : "files"}
                                </span>
                                <span className="break-all font-mono">{skill.path}</span>
                              </div>
                            </>
                          }
                          action={
                            isConfirming ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => void handleRemove(skill)}
                                  className="rounded-full border border-error/40 px-3 py-1 text-xs font-medium text-error transition-colors hover:bg-error-light disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  {isDeleting ? "Removing…" : "Confirm"}
                                </button>
                                <button
                                  type="button"
                                  disabled={isDeleting}
                                  onClick={() => setConfirmDeletePath(null)}
                                  className="rounded-full border border-border px-3 py-1 text-xs font-medium text-ink-800 transition-colors hover:bg-surface-tertiary disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                  Cancel
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={deletingPath !== null}
                                onClick={() => setConfirmDeletePath(skill.path)}
                                className="rounded-full border border-border px-3.5 py-1 text-xs font-medium text-ink-800 transition-colors hover:bg-surface-tertiary disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                Remove
                              </button>
                            )
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </section>

          {/* Task 2 & Task 3: Add a skill */}
          <section className="grid min-w-0 grid-cols-1 gap-5 border-t border-border pt-6">
            <h2 className="text-sm font-semibold text-ink-900">Add a skill</h2>

            <div className="grid min-w-0 grid-cols-1 gap-2">
              <p className="flex items-center gap-2 text-xs text-muted">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full border border-warning bg-warning/30"
                />
                For this agent (kept in its memory)
              </p>

              <form onSubmit={handleGithubSubmit} className="grid min-w-0 grid-cols-1 gap-1.5">
                <label htmlFor="github-skill-url" className="text-xs font-medium text-ink-800">
                  From a GitHub link
                </label>
                <div className="flex min-w-0 items-center gap-2">
                  <input
                    id="github-skill-url"
                    type="url"
                    value={githubUrl}
                    onChange={(event) => setGithubUrl(event.target.value)}
                    placeholder="https://github.com/owner/repo/tree/main/path-to-skill"
                    disabled={isInstalling || isCloudOnly || !agentId}
                    className="field min-w-0 flex-1"
                  />
                  <button
                    type="submit"
                    disabled={!githubUrl.trim() || isInstalling || isCloudOnly || !agentId}
                    className="button-secondary shrink-0 px-4 py-2 text-xs"
                  >
                    {isInstalling && installProgress?.sourceUrl === githubUrl.trim()
                      ? "Adding…"
                      : "Add"}
                  </button>
                </div>
                <p className="text-xs text-muted">
                  A folder with a SKILL.md. Only add skills from people you trust: a skill can run
                  commands.
                </p>
              </form>

              {installProgress && installProgress.sourceUrl === githubUrl.trim() && (
                <InstallProgressBanner
                  progress={installProgress}
                  onCancel={() => cancelSkillInstall(installProgress.installId)}
                />
              )}

              {pendingConflict && pendingConflict.origin === "github" && (
                <ConflictPrompt
                  skillName={pendingConflict.skillName}
                  busy={isInstalling}
                  onReplace={() => void runInstall(pendingConflict.url, "github", true)}
                  onCancel={() => setPendingConflict(null)}
                />
              )}

              {installError && (
                <p className="break-words text-xs text-error" role="alert">
                  {installError}
                </p>
              )}
            </div>

            <form onSubmit={handleAskSubmit} className="grid min-w-0 grid-cols-1 gap-1.5">
              <label htmlFor="ask-agent-skill" className="text-xs font-medium text-ink-800">
                Ask {agentName} to make one
              </label>
              <div className="flex min-w-0 items-center gap-2">
                <input
                  id="ask-agent-skill"
                  type="text"
                  value={askPrompt}
                  onChange={(event) => setAskPrompt(event.target.value)}
                  placeholder="For example: how to plan my week with me on Sunday evenings"
                  disabled={!agentId}
                  className="field min-w-0 flex-1"
                />
                <button
                  type="submit"
                  disabled={!askPrompt.trim() || !agentId}
                  className="button-secondary shrink-0 px-4 py-2 text-xs"
                >
                  Ask
                </button>
              </div>
              <p className="text-xs text-muted">
                The agent writes it into its memory in the main chat. You&apos;ll see it here
                afterwards.
              </p>
            </form>
          </section>

          {/* Task 4: Letta's collection */}
          <section className="grid min-w-0 grid-cols-1 gap-3 border-t border-border pt-6">
            <div className="flex min-w-0 items-center justify-between gap-2">
              <button
                type="button"
                onClick={toggleCollectionCollapsed}
                aria-expanded={!collectionCollapsed}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="text-sm font-semibold text-ink-900">Letta&apos;s collection</span>
                {skillCollection.length > 0 && (
                  <span className="text-xs text-muted">{skillCollection.length}</span>
                )}
              </button>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  disabled={collectionLoading}
                  onClick={() => void loadSkillCollection(true)}
                  aria-label="Refresh collection"
                  title="Refresh"
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-ink-900/8 hover:text-ink-800 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {collectionLoading ? (
                    <Spinner className="h-3.5 w-3.5" />
                  ) : (
                    <RefreshIcon className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={toggleCollectionCollapsed}
                  aria-label={
                    collectionCollapsed ? "Expand Letta's collection" : "Collapse Letta's collection"
                  }
                  className="rounded-lg p-1.5 text-muted transition-colors hover:bg-ink-900/8 hover:text-ink-800"
                >
                  {collectionCollapsed ? (
                    <ChevronRightIcon className="h-4 w-4" />
                  ) : (
                    <ChevronDownIcon className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {!collectionCollapsed && (
              <div className="grid min-w-0 grid-cols-1 gap-3">
                <input
                  type="search"
                  value={collectionSearch}
                  onChange={(event) => setCollectionSearch(event.target.value)}
                  placeholder="Search skills"
                  aria-label="Search skills"
                  className="field w-full"
                />
                <p className="text-xs text-muted">From github.com/letta-ai/skills (MIT)</p>

                {installProgress && installProgress.sourceUrl !== githubUrl.trim() && (
                  <InstallProgressBanner
                    progress={installProgress}
                    onCancel={() => cancelSkillInstall(installProgress.installId)}
                  />
                )}

                {pendingConflict && pendingConflict.origin === "collection" && (
                  <ConflictPrompt
                    skillName={pendingConflict.skillName}
                    busy={isInstalling}
                    onReplace={() => void runInstall(pendingConflict.url, "collection", true)}
                    onCancel={() => setPendingConflict(null)}
                  />
                )}

                {collectionError && (
                  <p className="break-words text-sm text-error" role="alert">
                    {collectionError}
                  </p>
                )}

                {collectionLoading && skillCollection.length === 0 ? (
                  <div className="flex justify-center py-6">
                    <Spinner className="h-5 w-5 text-muted" />
                  </div>
                ) : filteredCollection.length === 0 ? (
                  <p className="text-sm text-muted">
                    {skillCollection.length === 0
                      ? "No skills available in the collection."
                      : "No skills match your search."}
                  </p>
                ) : (
                  <div className="flex min-w-0 flex-col gap-2">
                    {filteredCollection.map((item) => {
                      const added = isCollectionSkillInstalled(item, installedSkills);
                      const isExpanded = expandedCollectionId === item.id;
                      const isAddingThis =
                        isInstalling && installProgress?.sourceUrl === item.url;

                      return (
                        <SkillRow
                          key={item.id}
                          name={item.name}
                          description={item.description}
                          needsSetup={item.needsSetup}
                          expanded={isExpanded}
                          onToggleExpand={() =>
                            setExpandedCollectionId((prev) => (prev === item.id ? null : item.id))
                          }
                          details={
                            <>
                              <p className="whitespace-pre-wrap break-words leading-relaxed text-ink-700">
                                {item.description || "No description provided."}
                              </p>
                              <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-muted">
                                <span>
                                  {item.fileCount} {item.fileCount === 1 ? "file" : "files"}
                                </span>
                                <span className="break-all font-mono">{item.repoPath}</span>
                              </div>
                            </>
                          }
                          action={
                            added ? (
                              <button
                                type="button"
                                disabled
                                className="cursor-not-allowed rounded-full border border-border px-3.5 py-1 text-xs font-medium text-muted opacity-60"
                              >
                                Added
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isInstalling || isCloudOnly || !agentId}
                                onClick={() => handleCollectionAdd(item)}
                                className="rounded-full border border-border px-3.5 py-1 text-xs font-medium text-ink-800 transition-colors hover:bg-surface-tertiary disabled:cursor-not-allowed disabled:opacity-50"
                              >
                                {isAddingThis ? "Adding…" : "Add"}
                              </button>
                            )
                          }
                        />
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
