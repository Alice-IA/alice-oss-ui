import { describe, expect, it } from "vitest";
import {
  CONTEXT_WINDOW_PRESETS,
  TOOLSET_OPTIONS,
  customKFromTokens,
  formatContextTokens,
  isValidToolsetPreference,
  presetForContextWindow,
  tokensForPreset,
  toolsetOptionFor,
} from "../../src/ui/lib/agent-settings";

describe("context window chip-to-tokens mapping", () => {
  it("maps every preset chip to its exact token limit", () => {
    expect(CONTEXT_WINDOW_PRESETS.map((preset) => [preset.label, preset.tokens])).toEqual([
      ["16k", 16_000],
      ["32k", 32_000],
      ["64k", 64_000],
      ["128k", 128_000],
      ["200k", 200_000],
      ["272k", 272_000],
      ["400k", 400_000],
      ["1M", 1_000_000],
    ]);

    for (const preset of CONTEXT_WINDOW_PRESETS) {
      expect(tokensForPreset(preset.id)).toBe(preset.tokens);
      expect(presetForContextWindow(preset.tokens)).toBe(preset.id);
    }
  });

  it("maps Custom k input to thousands of tokens (1049 -> 1,049,000)", () => {
    expect(tokensForPreset("custom", "1049")).toBe(1_049_000);
    expect(tokensForPreset("custom", 1049)).toBe(1_049_000);
    expect(tokensForPreset("custom", " 64 ")).toBe(64_000);
    expect(tokensForPreset("custom", "")).toBeNull();
    expect(tokensForPreset("custom", "0")).toBeNull();
    expect(tokensForPreset("custom", "-5")).toBeNull();
    expect(tokensForPreset("custom", "abc")).toBeNull();
  });

  it("identifies custom token counts and formats live token labels", () => {
    expect(presetForContextWindow(1_049_000)).toBe("custom");
    expect(presetForContextWindow(1_048_576)).toBe("custom");
    expect(presetForContextWindow(null)).toBe("custom");
    expect(customKFromTokens(1_049_000)).toBe("1049");
    expect(customKFromTokens(1_048_576)).toBe("1049");
    expect(customKFromTokens(null)).toBe("");

    expect(formatContextTokens(128_000)).toBe("128k");
    expect(formatContextTokens(1_000_000)).toBe("1M");
    expect(formatContextTokens(1_049_000)).toBe("1.049M");
    expect(formatContextTokens(1_048_576)).toBe("1.048576M");
  });
});

describe("toolset preference mapping", () => {
  it("lists the five hardcoded options in exact order with exact copy", () => {
    expect(TOOLSET_OPTIONS).toEqual([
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
    ]);
  });

  it("validates and resolves toolset preferences", () => {
    for (const pref of ["auto", "letta", "none", "default", "codex"] as const) {
      expect(isValidToolsetPreference(pref)).toBe(true);
      expect(toolsetOptionFor(pref).value).toBe(pref);
    }
    expect(isValidToolsetPreference("gemini")).toBe(false);
    expect(isValidToolsetPreference(null)).toBe(false);
  });
});
