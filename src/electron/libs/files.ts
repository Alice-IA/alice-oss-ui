import type { DirectoryListing, ListDirectoryOptions } from "../types.js";
import { request } from "./control.js";

type ListInDirectoryReply = {
  type: string;
  request_id?: string;
  path?: string;
  folders?: string[];
  files?: string[];
  hasMore?: boolean;
  total?: number;
  success?: boolean;
  error?: string;
};

type ReadFileReply = {
  type: string;
  request_id?: string;
  path?: string;
  content: string | null;
  encoding?: string;
  success?: boolean;
  error?: string;
};

function assertSuccess<T extends { success?: boolean; error?: string }>(reply: T, fallback: string): T {
  if (reply.success === false) {
    throw new Error(reply.error?.trim() || fallback);
  }
  return reply;
}

/** List immediate children of a directory via the app-server `list_in_directory` command. */
export async function listDirectory(
  path: string,
  options: ListDirectoryOptions = {},
): Promise<DirectoryListing> {
  const body: Record<string, unknown> = { path };
  if (options.includeFiles !== undefined) body.include_files = options.includeFiles;
  if (options.limit !== undefined) body.limit = options.limit;
  if (options.offset !== undefined) body.offset = options.offset;

  const reply = assertSuccess(
    await request<ListInDirectoryReply>("list_in_directory", body),
    `Failed to list ${path}.`,
  );

  return {
    path: reply.path ?? path,
    folders: Array.isArray(reply.folders) ? reply.folders : [],
    ...(Array.isArray(reply.files) ? { files: reply.files } : {}),
    hasMore: Boolean(reply.hasMore),
    ...(typeof reply.total === "number" ? { total: reply.total } : {}),
    success: reply.success ?? true,
    ...(reply.error !== undefined ? { error: reply.error } : {}),
  };
}

/** Read a UTF-8 text file via the app-server `read_file` command. */
export async function readTextFile(path: string): Promise<string> {
  const reply = assertSuccess(
    await request<ReadFileReply>("read_file", { path, encoding: "utf8" }),
    `Failed to read ${path}.`,
  );
  return reply.content ?? "";
}

/** Read a binary file as base64 via the app-server `read_file` command. */
export async function readBinaryFile(path: string): Promise<string> {
  const reply = assertSuccess(
    await request<ReadFileReply>("read_file", { path, encoding: "base64" }),
    `Failed to read ${path}.`,
  );
  return reply.content ?? "";
}
