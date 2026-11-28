import { useEffect, useState } from "react";
import { folderName } from "../lib/format";
import { joinChildPath } from "../lib/files";
import { EMPTY_FILES_ROOT, NEW_CHAT, selectCwd, useAppStore } from "../store";
import type { FilesRootState } from "../store";
import { ChevronDownIcon, ChevronRightIcon, FileIcon, FolderIcon, RefreshIcon, Spinner } from "./icons";

function FolderContents({
  root,
  folderPath,
  depth,
  rootState,
  onToggleFolder,
  onSelectFile,
  onLoadMore,
}: {
  root: string;
  folderPath: string;
  depth: number;
  rootState: FilesRootState;
  onToggleFolder: (folderPath: string) => void;
  onSelectFile: (filePath: string) => void;
  onLoadMore: (folderPath: string) => void;
}) {
  const entry = rootState.children[folderPath];
  const indentPx = depth * 14 + 8;

  if (!entry || entry.loading) {
    return (
      <div
        className="flex items-center gap-2 py-1.5 text-xs text-muted"
        style={{ paddingLeft: `${indentPx}px` }}
      >
        <Spinner className="h-3.5 w-3.5 shrink-0" />
        <span>Loading…</span>
      </div>
    );
  }

  if (entry.error && entry.folders.length === 0 && entry.files.length === 0) {
    return (
      <div
        className="py-1.5 pr-2 text-xs text-error break-words"
        role="alert"
        style={{ paddingLeft: `${indentPx}px` }}
      >
        {entry.error}
      </div>
    );
  }

  const isEmpty = entry.folders.length === 0 && entry.files.length === 0 && !entry.hasMore;
  if (isEmpty) {
    return (
      <div className="py-1 text-xs text-muted" style={{ paddingLeft: `${indentPx}px` }}>
        (empty)
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-0.5">
      {entry.folders.map((name) => {
        const childPath = joinChildPath(folderPath, name);
        const isExpanded = Boolean(rootState.expanded[childPath]);
        return (
          <div key={childPath}>
            <button
              type="button"
              aria-expanded={isExpanded}
              onClick={() => onToggleFolder(childPath)}
              title={childPath}
              style={{ paddingLeft: `${indentPx}px` }}
              className="flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2 text-left text-sm text-ink-800 transition-colors hover:bg-ink-900/5"
            >
              {isExpanded ? (
                <ChevronDownIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
              ) : (
                <ChevronRightIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
              )}
              <FolderIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{name}</span>
            </button>
            {isExpanded && (
              <FolderContents
                root={root}
                folderPath={childPath}
                depth={depth + 1}
                rootState={rootState}
                onToggleFolder={onToggleFolder}
                onSelectFile={onSelectFile}
                onLoadMore={onLoadMore}
              />
            )}
          </div>
        );
      })}

      {entry.files.map((name) => {
        const filePath = joinChildPath(folderPath, name);
        const isSelected = rootState.selectedFile === filePath;
        return (
          <button
            key={filePath}
            type="button"
            onClick={() => onSelectFile(filePath)}
            title={filePath}
            style={{ paddingLeft: `${indentPx + 18}px` }}
            className={`flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2 text-left text-sm transition-colors ${isSelected ? "bg-ink-900/8 text-ink-900" : "text-ink-800 hover:bg-ink-900/5"}`}
          >
            <FileIcon className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
          </button>
        );
      })}

      {entry.error && (
        <div
          className="py-1 pr-2 text-xs text-error break-words"
          role="alert"
          style={{ paddingLeft: `${indentPx + 18}px` }}
        >
          {entry.error}
        </div>
      )}

      {entry.hasMore && (
        <button
          type="button"
          disabled={entry.loadingMore}
          onClick={() => onLoadMore(folderPath)}
          style={{ paddingLeft: `${indentPx + 18}px` }}
          className="flex w-full items-center gap-1.5 rounded-lg py-1.5 pr-2 text-left text-xs font-medium text-accent transition-colors hover:bg-ink-900/5 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {entry.loadingMore ? (
            <>
              <Spinner className="h-3 w-3 shrink-0" />
              <span>Loading more…</span>
            </>
          ) : (
            <span>Load more</span>
          )}
        </button>
      )}
    </div>
  );
}

function FilePreviewPane({ rootState }: { rootState: FilesRootState }) {
  const { selectedFile, fileKind, fileContent, fileLoading, fileError } = rootState;
  const [brokenImageFor, setBrokenImageFor] = useState<string | null>(null);

  if (!selectedFile) {
    return (
      <div className="flex flex-1 items-center justify-center px-6 text-center">
        <p className="text-sm text-muted">
          Choose a file to read it. The working folder is set in the message box.
        </p>
      </div>
    );
  }

  const imageFailed = brokenImageFor === selectedFile;

  return (
    <>
      <div className="shrink-0 border-b border-border px-5 py-2.5">
        <div className="truncate font-mono text-xs text-muted" title={selectedFile}>
          {selectedFile}
        </div>
      </div>

      {fileLoading ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="h-5 w-5 text-muted" />
        </div>
      ) : fileError ? (
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <p className="whitespace-pre-wrap break-words text-sm text-error" role="alert">
            {fileError}
          </p>
        </div>
      ) : fileKind === "binary" || imageFailed ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center">
          <p className="text-sm text-muted">This file cannot be previewed.</p>
        </div>
      ) : fileKind === "image" && fileContent !== null ? (
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-5">
          <img
            src={fileContent}
            alt={folderName(selectedFile)}
            onError={() => setBrokenImageFor(selectedFile)}
            className="max-h-full max-w-full rounded object-contain"
          />
        </div>
      ) : fileContent !== null && fileContent.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-6 text-center">
          <p className="text-sm text-muted">This file is empty.</p>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-5">
          <pre className="m-0 whitespace-pre font-mono text-[13px] leading-relaxed text-ink-900">
            {fileContent ?? ""}
          </pre>
        </div>
      )}
    </>
  );
}

export function FilesView() {
  const activeId = useAppStore((state) => state.activeId);
  const root = useAppStore((state) => selectCwd(state, activeId ?? NEW_CHAT));
  const rootState = useAppStore((state) =>
    root ? (state.filesByRoot[root] ?? EMPTY_FILES_ROOT) : EMPTY_FILES_ROOT,
  );
  const loadFolder = useAppStore((state) => state.loadFolder);
  const loadMoreFolder = useAppStore((state) => state.loadMoreFolder);
  const toggleFolder = useAppStore((state) => state.toggleFolder);
  const selectFile = useAppStore((state) => state.selectFile);
  const refreshFiles = useAppStore((state) => state.refreshFiles);

  useEffect(() => {
    if (!root) return;
    if (!useAppStore.getState().filesByRoot[root]?.children[root]) {
      void loadFolder(root, root);
    }
  }, [root, loadFolder]);

  if (!root) {
    return (
      <main className="flex min-w-0 flex-1 items-center justify-center bg-surface px-6 text-center">
        <p className="text-sm text-muted">
          No working folder is set for this conversation. Choose one in the message box.
        </p>
      </main>
    );
  }

  const rootEntry = rootState.children[root];

  return (
    <main className="flex min-w-0 flex-1 flex-col bg-surface">
      <header className="app-drag flex h-12 shrink-0 items-center justify-center border-b border-border px-6">
        <span className="truncate text-sm font-medium text-muted">
          Files in {folderName(root)}
        </span>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="flex w-[30%] min-w-[220px] shrink-0 flex-col border-r border-border">
          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <span className="truncate font-mono text-xs text-muted" title={root}>
              {root}
            </span>
            <button
              type="button"
              disabled={Boolean(rootEntry?.loading)}
              onClick={() => void refreshFiles(root)}
              aria-label="Refresh files"
              title="Refresh"
              className="shrink-0 rounded-lg p-1.5 text-muted transition-colors hover:bg-ink-900/8 hover:text-ink-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {rootEntry?.loading ? (
                <Spinner className="h-4 w-4" />
              ) : (
                <RefreshIcon className="h-4 w-4" />
              )}
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <FolderContents
              root={root}
              folderPath={root}
              depth={0}
              rootState={rootState}
              onToggleFolder={(folderPath) => void toggleFolder(root, folderPath)}
              onSelectFile={(filePath) => void selectFile(root, filePath)}
              onLoadMore={(folderPath) => void loadMoreFolder(root, folderPath)}
            />
          </div>
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <FilePreviewPane rootState={rootState} />
        </div>
      </div>
    </main>
  );
}
