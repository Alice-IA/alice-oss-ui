import { homedir } from "node:os";
import { join } from "node:path";
import type { AgentMcpServerSummary, CustomMcpServerInput } from "../types.js";
import { request } from "./control.js";
import { readTextFile } from "./files.js";
import { getConnectionConfig } from "./settings.js";

export type LettaMcpServerEntry =
  | {
      name: string;
      transport: "http" | "sse";
      url: string;
      headers?: Record<string, string>;
    }
  | {
      name: string;
      transport: "stdio";
      command: string;
      args?: string[];
      cwd?: string;
      env?: Record<string, string>;
    };

export type LettaSettingsIo = {
  readFile: (path: string) => Promise<string>;
  writeFile: (path: string, content: string) => Promise<void>;
  now?: () => number;
};

type WriteFileReply = {
  type: string;
  request_id?: string;
  path?: string;
  success?: boolean;
  error?: string;
};

export function getLettaSettingsPath(): string {
  return getConnectionConfig().backend === "remote"
    ? "/root/.letta/settings.json"
    : join(homedir(), ".letta", "settings.json");
}

async function writeTextFile(path: string, content: string): Promise<void> {
  const reply = await request<WriteFileReply>("write_file", { path, content });
  if (reply.success === false) {
    throw new Error(reply.error?.trim() || `Failed to write ${path}.`);
  }
}

const defaultIo: LettaSettingsIo = {
  readFile: readTextFile,
  writeFile: writeTextFile,
  now: () => Date.now(),
};

export function parseLettaSettings(raw: string, settingsPath: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`Refusing to update ${settingsPath}: invalid JSON (${detail}).`, { cause: error });
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Refusing to update ${settingsPath}: expected a JSON object.`);
  }
  const obj = parsed as Record<string, unknown>;
  if (obj.agents !== undefined && !Array.isArray(obj.agents)) {
    throw new Error(`Refusing to update ${settingsPath}: expected "agents" to be an array.`);
  }
  return obj;
}

function asStringRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, val] of Object.entries(value)) {
    if (typeof val === "string") out[key] = val;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeServerEntry(raw: unknown): LettaMcpServerEntry | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  if (typeof item.name !== "string" || !item.name.trim()) return null;
  const transport = item.transport;

  if (transport === "stdio") {
    if (typeof item.command !== "string" || !item.command.trim()) return null;
    const args = Array.isArray(item.args)
      ? item.args.filter((arg): arg is string => typeof arg === "string")
      : undefined;
    const env = asStringRecord(item.env);
    return {
      name: item.name,
      transport: "stdio",
      command: item.command,
      ...(args && args.length > 0 ? { args } : {}),
      ...(typeof item.cwd === "string" && item.cwd ? { cwd: item.cwd } : {}),
      ...(env ? { env } : {}),
    };
  }

  if (transport === "http" || transport === "sse") {
    if (typeof item.url !== "string" || !item.url.trim()) return null;
    const headers = asStringRecord(item.headers);
    return {
      name: item.name,
      transport,
      url: item.url,
      ...(headers ? { headers } : {}),
    };
  }

  return null;
}

/** Project a server entry to a renderer-safe summary (never exposing secret header/env values). */
export function summarizeMcpServer(entry: LettaMcpServerEntry): AgentMcpServerSummary {
  if (entry.transport === "stdio") {
    return {
      name: entry.name,
      transport: "stdio",
      command: entry.command,
      args: entry.args ?? [],
      envKeys: Object.keys(entry.env ?? {}),
    };
  }
  return {
    name: entry.name,
    transport: entry.transport,
    url: entry.url,
    headerKeys: Object.keys(entry.headers ?? {}),
  };
}

export function readAgentMcpServersFromJson(raw: string, agentId: string, settingsPath: string): LettaMcpServerEntry[] {
  const parsed = parseLettaSettings(raw, settingsPath);
  const agents = Array.isArray(parsed.agents) ? parsed.agents : [];
  const entry = agents.find(
    (item): item is Record<string, unknown> =>
      Boolean(item) && typeof item === "object" && (item as Record<string, unknown>).agentId === agentId,
  );
  if (!entry || !Array.isArray(entry.mcpServers)) return [];
  return entry.mcpServers
    .map(normalizeServerEntry)
    .filter((server): server is LettaMcpServerEntry => server !== null);
}

/**
 * Merge or replace one MCP server entry on `agentId` inside a parsed settings.json payload,
 * preserving all other top-level keys and all other agents verbatim.
 */
export function mergeAgentMcpServer(
  raw: string,
  agentId: string,
  entry: LettaMcpServerEntry,
  settingsPath: string,
): string {
  const trimmedAgentId = agentId.trim();
  if (!trimmedAgentId) throw new Error("Agent id is required to update mcpServers.");

  const parsed = parseLettaSettings(raw, settingsPath);
  const existingAgents = Array.isArray(parsed.agents) ? [...parsed.agents] : [];
  const targetIndex = existingAgents.findIndex(
    (item) => Boolean(item) && typeof item === "object" && (item as Record<string, unknown>).agentId === trimmedAgentId,
  );

  if (targetIndex >= 0) {
    const existingAgent = existingAgents[targetIndex] as Record<string, unknown>;
    const currentServers = Array.isArray(existingAgent.mcpServers)
      ? existingAgent.mcpServers
          .map(normalizeServerEntry)
          .filter((server): server is LettaMcpServerEntry => server !== null)
      : [];
    const nextServers = [
      ...currentServers.filter((server) => server.name !== entry.name),
      entry,
    ];
    existingAgents[targetIndex] = {
      ...existingAgent,
      mcpServers: nextServers,
    };
  } else {
    existingAgents.push({
      agentId: trimmedAgentId,
      mcpServers: [entry],
    });
  }

  return `${JSON.stringify({ ...parsed, agents: existingAgents }, null, 2)}\n`;
}

/**
 * Remove one MCP server entry by name from `agentId` inside a parsed settings.json payload,
 * preserving all other agents and top-level keys verbatim.
 */
export function removeAgentMcpServerFromJson(
  raw: string,
  agentId: string,
  serverName: string,
  settingsPath: string,
): string | null {
  const trimmedAgentId = agentId.trim();
  if (!trimmedAgentId) throw new Error("Agent id is required to update mcpServers.");

  const parsed = parseLettaSettings(raw, settingsPath);
  const existingAgents = Array.isArray(parsed.agents) ? [...parsed.agents] : [];
  const targetIndex = existingAgents.findIndex(
    (item) => Boolean(item) && typeof item === "object" && (item as Record<string, unknown>).agentId === trimmedAgentId,
  );
  if (targetIndex < 0) return null;

  const existingAgent = existingAgents[targetIndex] as Record<string, unknown>;
  if (!Array.isArray(existingAgent.mcpServers)) return null;

  const currentServers = existingAgent.mcpServers
    .map(normalizeServerEntry)
    .filter((server): server is LettaMcpServerEntry => server !== null);
  const nextServers = currentServers.filter((server) => server.name !== serverName);
  if (nextServers.length === currentServers.length) return null;

  const updatedAgent = { ...existingAgent };
  if (nextServers.length === 0) delete updatedAgent.mcpServers;
  else updatedAgent.mcpServers = nextServers;
  existingAgents[targetIndex] = updatedAgent;

  return `${JSON.stringify({ ...parsed, agents: existingAgents }, null, 2)}\n`;
}

export async function removeAgentMcpServer(
  agentId: string,
  serverName: string,
  settingsPath = getLettaSettingsPath(),
  io: LettaSettingsIo = defaultIo,
): Promise<{ settingsPath: string; backupPath: string } | null> {
  const raw = await io.readFile(settingsPath);
  const nextContent = removeAgentMcpServerFromJson(raw, agentId, serverName, settingsPath);
  if (!nextContent) return null;
  const timestamp = (io.now ?? Date.now)();
  const backupPath = `${settingsPath}.bak-${timestamp}`;
  await io.writeFile(backupPath, raw);
  await io.writeFile(settingsPath, nextContent);
  return { settingsPath, backupPath };
}

export async function readAgentMcpServers(
  agentId: string,
  settingsPath = getLettaSettingsPath(),
  io: LettaSettingsIo = defaultIo,
): Promise<AgentMcpServerSummary[]> {
  const raw = await io.readFile(settingsPath);
  return readAgentMcpServersFromJson(raw, agentId, settingsPath).map(summarizeMcpServer);
}

export async function writeAgentMcpServer(
  agentId: string,
  entry: LettaMcpServerEntry,
  settingsPath = getLettaSettingsPath(),
  io: LettaSettingsIo = defaultIo,
): Promise<{ settingsPath: string; backupPath: string }> {
  const raw = await io.readFile(settingsPath);
  // Parse and merge before touching disk so unparseable JSON aborts before backup or write.
  const nextContent = mergeAgentMcpServer(raw, agentId, entry, settingsPath);
  const timestamp = (io.now ?? Date.now)();
  const backupPath = `${settingsPath}.bak-${timestamp}`;
  await io.writeFile(backupPath, raw);
  await io.writeFile(settingsPath, nextContent);
  return { settingsPath, backupPath };
}

export function buildCustomMcpEntry(input: CustomMcpServerInput): LettaMcpServerEntry {
  const name = input.name.trim();
  if (!name) throw new Error("Server name is required.");

  if (input.transport === "stdio") {
    const command = input.command?.trim() ?? "";
    if (!command) throw new Error("Command is required for stdio MCP servers.");
    const args = (input.args ?? []).map((arg) => arg.trim()).filter(Boolean);
    const env = asStringRecord(input.env);
    return {
      name,
      transport: "stdio",
      command,
      ...(args.length > 0 ? { args } : {}),
      ...(env ? { env } : {}),
    };
  }

  const url = input.url?.trim() ?? "";
  if (!url) throw new Error("URL is required for HTTP/SSE MCP servers.");
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new Error("Enter a valid URL (for example https://example.com/mcp).");
  }
  if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
    throw new Error("MCP server URL must start with http:// or https://.");
  }
  const headers = asStringRecord(input.headers);
  return {
    name,
    transport: input.transport,
    url: parsedUrl.toString(),
    ...(headers ? { headers } : {}),
  };
}
