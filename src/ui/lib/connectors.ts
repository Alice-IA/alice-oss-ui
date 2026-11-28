import { toolLabel } from "./format";

export type McpToolEntry = {
  name: string;
  label: string;
};

export type McpToolGroup = {
  server: string;
  tools: McpToolEntry[];
};

const READY_STATUSES = new Set(["connected", "ready", "ok", "active", "online"]);

/** True when an MCP server status string indicates a healthy connection. */
export function isConnectorReady(status: string): boolean {
  return READY_STATUSES.has(status.trim().toLowerCase());
}

/**
 * Group `mcp__<server>__<tool>` names by server, formatting each tool with `toolLabel`.
 */
export function groupMcpTools(tools: readonly string[]): McpToolGroup[] {
  const byServer = new Map<string, McpToolEntry[]>();
  const seen = new Set<string>();

  for (const name of tools) {
    if (!name.startsWith("mcp__") || seen.has(name)) continue;
    seen.add(name);

    const rest = name.slice("mcp__".length);
    const separator = rest.indexOf("__");
    const server = separator > 0 ? rest.slice(0, separator) : "other";
    const entries = byServer.get(server) ?? [];
    entries.push({ name, label: toolLabel(name) });
    byServer.set(server, entries);
  }

  return Array.from(byServer, ([server, items]) => ({ server, tools: items }));
}
