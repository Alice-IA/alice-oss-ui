import type { ToolsetPreference } from "../types";

export const CONTEXT_WINDOW_PRESETS = [
  { id: "16k", label: "16k", tokens: 16_000 },
  { id: "32k", label: "32k", tokens: 32_000 },
  { id: "64k", label: "64k", tokens: 64_000 },
  { id: "128k", label: "128k", tokens: 128_000 },
  { id: "200k", label: "200k", tokens: 200_000 },
  { id: "272k", label: "272k", tokens: 272_000 },
  { id: "400k", label: "400k", tokens: 400_000 },
  { id: "1M", label: "1M", tokens: 1_000_000 },
] as const;

export type ContextWindowPresetId = (typeof CONTEXT_WINDOW_PRESETS)[number]["id"] | "custom";

export function presetForContextWindow(tokens: number | null | undefined): ContextWindowPresetId {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) return "custom";
  const match = CONTEXT_WINDOW_PRESETS.find((preset) => preset.tokens === tokens);
  return match ? match.id : "custom";
}

export function tokensForPreset(
  preset: ContextWindowPresetId,
  customK?: string | number,
): number | null {
  if (preset !== "custom") {
    return CONTEXT_WINDOW_PRESETS.find((item) => item.id === preset)?.tokens ?? null;
  }
  const raw = typeof customK === "number" ? String(customK) : String(customK ?? "").trim();
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 1_000);
}

export function customKFromTokens(tokens: number | null | undefined): string {
  if (typeof tokens !== "number" || !Number.isFinite(tokens) || tokens <= 0) return "";
  return String(Math.round(tokens / 1_000));
}

export function formatContextTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${Number((tokens / 1_000_000).toFixed(6))}M`;
  }
  if (tokens >= 1_000) {
    return `${Number((tokens / 1_000).toFixed(3))}k`;
  }
  return String(tokens);
}

export type ToolsetOptionItem = {
  value: ToolsetPreference;
  label: string;
  description: string;
};

/**
 * Hardcoded toolset choices from `ToolsetPreference = ToolsetName | "auto"`
 * (`toolset-protocol.d.ts`). Remote app servers do not emit `available_toolsets`.
 */
export const TOOLSET_OPTIONS: readonly ToolsetOptionItem[] = [
  {
    value: "auto",
    label: "Automatic",
    description: "Picks the right set for the model. Recommended.",
  },
  {
    value: "letta",
    label: "Letta all-in-one (experimental)",
    description: "One set meant to work with every model.",
  },
  {
    value: "none",
    label: "No built-in tools",
    description: "Only skills and connected tools. For a companion that mostly chats.",
  },
  {
    value: "default",
    label: "Claude-style tools",
    description: "Best for Claude and most models other than OpenAI's.",
  },
  {
    value: "codex",
    label: "Codex-style tools",
    description: "Best for OpenAI GPT models.",
  },
] as const;

export function isValidToolsetPreference(value: unknown): value is ToolsetPreference {
  return (
    typeof value === "string" && TOOLSET_OPTIONS.some((option) => option.value === value)
  );
}

export function toolsetOptionFor(preference: ToolsetPreference): ToolsetOptionItem {
  return TOOLSET_OPTIONS.find((option) => option.value === preference) ?? TOOLSET_OPTIONS[0]!;
}
