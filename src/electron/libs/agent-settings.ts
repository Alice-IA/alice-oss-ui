import type {
  ReflectionMergeMode,
  ReflectionSettings,
  ReflectionTriggerMode,
  ToolsetName,
  ToolsetPreference,
  ToolsetState,
} from "../types.js";
import { getLastDeviceStatus, request } from "./control.js";

type UpdateToolsetReply = {
  type: string;
  request_id?: string;
  success?: boolean;
  error?: string;
  current_toolset?: unknown;
  current_toolset_preference?: unknown;
};

type SyncReply = {
  type: string;
  request_id?: string;
  success?: boolean;
  error?: string;
};

type SecretListReply = {
  type: string;
  request_id?: string;
  success?: boolean;
  error?: string;
  secrets?: Array<{ key?: unknown; value?: unknown }>;
};

type SecretApplyReply = {
  type: string;
  request_id?: string;
  success?: boolean;
  error?: string;
  names?: unknown[];
};

type ReflectionSnapshotWire = {
  agent_id?: unknown;
  trigger?: unknown;
  step_count?: unknown;
  merge?: unknown;
  merge_instructions?: unknown;
};

type ReflectionSettingsReply = {
  type: string;
  request_id?: string;
  success?: boolean;
  error?: string;
  reflection_settings?: ReflectionSnapshotWire | null;
};

const VALID_TOOLSET_NAMES = new Set<ToolsetName>(["codex", "default", "letta", "none"]);
const VALID_TOOLSET_PREFERENCES = new Set<ToolsetPreference>([
  "auto",
  "letta",
  "none",
  "default",
  "codex",
]);
const VALID_TRIGGERS = new Set<ReflectionTriggerMode>(["off", "step-count", "compaction-event"]);
const VALID_MERGES = new Set<ReflectionMergeMode>(["auto", "explicit"]);

function normalizeToolsetName(value: unknown): ToolsetName | null {
  return typeof value === "string" && VALID_TOOLSET_NAMES.has(value as ToolsetName)
    ? (value as ToolsetName)
    : null;
}

function normalizeToolsetPreference(value: unknown): ToolsetPreference | null {
  return typeof value === "string" && VALID_TOOLSET_PREFERENCES.has(value as ToolsetPreference)
    ? (value as ToolsetPreference)
    : null;
}

function requireRuntimeScope(agentId: string, conversationId: string): {
  agent_id: string;
  conversation_id: string;
} {
  const aid = agentId.trim();
  const cid = conversationId.trim();
  if (!aid) throw new Error("No agent is selected.");
  if (!cid) throw new Error("Open a chat first.");
  return { agent_id: aid, conversation_id: cid };
}

/**
 * Best-effort read of the current toolset preference for the active conversation.
 * Remote app servers may not emit DeviceStatus; returns nulls when unavailable
 * so callers never wait on or hide the five hardcoded toolset choices.
 */
export async function getToolsetPreference(input: {
  agentId: string;
  conversationId: string;
}): Promise<ToolsetState> {
  const runtime = requireRuntimeScope(input.agentId, input.conversationId);
  try {
    await request<SyncReply>("sync", {
      runtime,
      force_device_status: true,
    });
  } catch {
    // DeviceStatus may not be emitted by all backends; fall back to cached status.
  }
  const status = getLastDeviceStatus();
  return {
    currentToolset: normalizeToolsetName(status?.current_toolset),
    currentToolsetPreference: normalizeToolsetPreference(status?.current_toolset_preference),
  };
}

/** Update the built-in toolset preference for the active conversation runtime. */
export async function updateToolsetPreference(input: {
  agentId: string;
  conversationId: string;
  preference: ToolsetPreference;
}): Promise<ToolsetState> {
  const runtime = requireRuntimeScope(input.agentId, input.conversationId);
  if (!VALID_TOOLSET_PREFERENCES.has(input.preference)) {
    throw new Error(`Invalid toolset preference: ${String(input.preference)}`);
  }
  const reply = await request<UpdateToolsetReply>("update_toolset", {
    runtime,
    toolset_preference: input.preference,
  });
  return {
    currentToolset: normalizeToolsetName(reply.current_toolset),
    currentToolsetPreference:
      normalizeToolsetPreference(reply.current_toolset_preference) ?? input.preference,
  };
}

/**
 * Extract only secret names from `secret_list_response`, immediately discarding
 * all plaintext values so they can never be cached, logged, or forwarded.
 */
export function sanitizeSecretNames(reply: Pick<SecretListReply, "secrets">): string[] {
  if (!Array.isArray(reply.secrets)) return [];
  const names: string[] = [];
  for (const entry of reply.secrets) {
    if (entry && typeof entry.key === "string" && entry.key.trim().length > 0) {
      names.push(entry.key.trim());
    }
  }
  return names;
}

function normalizeSecretNames(names: unknown): string[] {
  if (!Array.isArray(names)) return [];
  return names.filter((name): name is string => typeof name === "string" && name.trim().length > 0);
}

/** List secret names for an agent. Plaintext values are discarded immediately. */
export async function listAgentSecrets(agentId: string): Promise<string[]> {
  const aid = agentId.trim();
  if (!aid) throw new Error("No agent is selected.");
  const reply = await request<SecretListReply>("secret_list", { agent_id: aid });
  return sanitizeSecretNames(reply);
}

/** Add or update a single agent secret; returns the updated list of secret names. */
export async function setAgentSecret(input: {
  agentId: string;
  key: string;
  value: string;
}): Promise<string[]> {
  const aid = input.agentId.trim();
  const normalizedKey = input.key.trim().toUpperCase();
  if (!aid) throw new Error("No agent is selected.");
  if (!normalizedKey) throw new Error("Secret name is required.");
  if (!input.value) throw new Error("Secret value is required.");
  const reply = await request<SecretApplyReply>("secret_apply", {
    agent_id: aid,
    set: { [normalizedKey]: input.value },
    unset: [],
  });
  return normalizeSecretNames(reply.names);
}

/** Remove an agent secret by name; returns the updated list of secret names. */
export async function deleteAgentSecret(input: {
  agentId: string;
  key: string;
}): Promise<string[]> {
  const aid = input.agentId.trim();
  const normalizedKey = input.key.trim().toUpperCase();
  if (!aid) throw new Error("No agent is selected.");
  if (!normalizedKey) throw new Error("Secret name is required.");
  const reply = await request<SecretApplyReply>("secret_apply", {
    agent_id: aid,
    set: {},
    unset: [normalizedKey],
  });
  return normalizeSecretNames(reply.names);
}

export function toReflectionSettings(
  snapshot: ReflectionSnapshotWire | null | undefined,
): ReflectionSettings | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const trigger =
    typeof snapshot.trigger === "string" && VALID_TRIGGERS.has(snapshot.trigger as ReflectionTriggerMode)
      ? (snapshot.trigger as ReflectionTriggerMode)
      : "off";
  const rawStep = snapshot.step_count;
  const stepCount =
    typeof rawStep === "number" && Number.isFinite(rawStep) && rawStep > 0
      ? Math.round(rawStep)
      : 25;
  const merge =
    typeof snapshot.merge === "string" && VALID_MERGES.has(snapshot.merge as ReflectionMergeMode)
      ? (snapshot.merge as ReflectionMergeMode)
      : "auto";
  return {
    trigger,
    stepCount,
    merge,
    ...(typeof snapshot.merge_instructions === "string" && snapshot.merge_instructions
      ? { mergeInstructions: snapshot.merge_instructions }
      : {}),
  };
}

/** Load dreaming / reflection settings for the agent in the active conversation's scope. */
export async function getReflectionSettings(input: {
  agentId: string;
  conversationId: string;
}): Promise<ReflectionSettings | null> {
  const runtime = requireRuntimeScope(input.agentId, input.conversationId);
  const reply = await request<ReflectionSettingsReply>("get_reflection_settings", { runtime });
  return toReflectionSettings(reply.reflection_settings);
}

/** Persist dreaming / reflection settings on the Letta server. */
export async function setReflectionSettings(input: {
  agentId: string;
  conversationId: string;
  settings: ReflectionSettings;
}): Promise<ReflectionSettings | null> {
  const runtime = requireRuntimeScope(input.agentId, input.conversationId);
  const stepCount = Math.round(Number(input.settings.stepCount));
  if (!Number.isInteger(stepCount) || stepCount <= 0) {
    throw new Error("Dream step count must be a positive whole number.");
  }
  const reply = await request<ReflectionSettingsReply>("set_reflection_settings", {
    runtime,
    settings: {
      trigger: input.settings.trigger,
      step_count: stepCount,
      merge: input.settings.merge,
      ...(input.settings.mergeInstructions !== undefined
        ? { merge_instructions: input.settings.mergeInstructions }
        : {}),
    },
    scope: "both",
  });
  return toReflectionSettings(reply.reflection_settings);
}
