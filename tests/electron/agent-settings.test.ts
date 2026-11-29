import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
const getLastDeviceStatus = vi.fn();
vi.mock("../../src/electron/libs/control", () => ({
  request,
  getLastDeviceStatus,
}));

const agentSettings = await import("../../src/electron/libs/agent-settings");

beforeEach(() => {
  request.mockReset();
  getLastDeviceStatus.mockReset();
  getLastDeviceStatus.mockReturnValue(null);
});

describe("agent secrets", () => {
  it("discards plaintext secret values immediately so they never reach the renderer payload", async () => {
    const plaintextA = "sk-live-secret-alpha-999";
    const plaintextB = "ghp_secret_beta_12345";
    request.mockResolvedValue({
      type: "secret_list_response",
      request_id: "req-1",
      success: true,
      secrets: [
        { key: "OPENAI_API_KEY", value: plaintextA },
        { key: "GITHUB_TOKEN", value: plaintextB },
      ],
    });

    const payload = await agentSettings.listAgentSecrets("agent-1");

    expect(request).toHaveBeenCalledWith("secret_list", { agent_id: "agent-1" });
    expect(payload).toEqual(["OPENAI_API_KEY", "GITHUB_TOKEN"]);
    expect(payload.every((item) => typeof item === "string")).toBe(true);
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain(plaintextA);
    expect(serialized).not.toContain(plaintextB);
  });

  it("sanitizeSecretNames drops invalid entries and never includes values", () => {
    const payload = agentSettings.sanitizeSecretNames({
      secrets: [
        { key: "VALID_KEY", value: "top-secret-value" },
        { key: "", value: "empty-key-secret" },
        { key: undefined, value: "missing-key-secret" },
      ],
    });
    expect(payload).toEqual(["VALID_KEY"]);
    expect(JSON.stringify(payload)).not.toContain("secret");
  });

  it("normalizes secret names to uppercase when adding and removing via secret_apply", async () => {
    request.mockResolvedValueOnce({
      type: "secret_apply_response",
      success: true,
      names: ["MY_API_KEY"],
    });
    const added = await agentSettings.setAgentSecret({
      agentId: "agent-1",
      key: "  my_api_key ",
      value: "secret-val",
    });
    expect(request).toHaveBeenCalledWith("secret_apply", {
      agent_id: "agent-1",
      set: { MY_API_KEY: "secret-val" },
      unset: [],
    });
    expect(added).toEqual(["MY_API_KEY"]);
    expect(JSON.stringify(added)).not.toContain("secret-val");

    request.mockResolvedValueOnce({
      type: "secret_apply_response",
      success: true,
      names: [],
    });
    const remaining = await agentSettings.deleteAgentSecret({
      agentId: "agent-1",
      key: "my_api_key",
    });
    expect(request).toHaveBeenCalledWith("secret_apply", {
      agent_id: "agent-1",
      set: {},
      unset: ["MY_API_KEY"],
    });
    expect(remaining).toEqual([]);
  });
});

describe("toolset preference", () => {
  it("issues update_toolset with runtime scope and preference", async () => {
    request.mockResolvedValue({
      type: "update_toolset_response",
      success: true,
      current_toolset: "codex",
      current_toolset_preference: "codex",
    });

    const result = await agentSettings.updateToolsetPreference({
      agentId: "agent-1",
      conversationId: "conv-1",
      preference: "codex",
    });

    expect(request).toHaveBeenCalledWith("update_toolset", {
      runtime: { agent_id: "agent-1", conversation_id: "conv-1" },
      toolset_preference: "codex",
    });
    expect(result).toEqual({
      currentToolset: "codex",
      currentToolsetPreference: "codex",
    });
  });

  it("rejects when there is no active conversation", async () => {
    await expect(
      agentSettings.updateToolsetPreference({
        agentId: "agent-1",
        conversationId: "",
        preference: "auto",
      }),
    ).rejects.toThrow("Open a chat first.");
    expect(request).not.toHaveBeenCalled();
  });
});

describe("dreaming / reflection settings", () => {
  it("reads and writes reflection settings with active conversation runtime scope", async () => {
    request.mockResolvedValueOnce({
      type: "get_reflection_settings_response",
      success: true,
      reflection_settings: {
        agent_id: "agent-1",
        trigger: "step-count",
        step_count: 25,
        merge: "explicit",
        merge_instructions: "",
      },
    });

    const loaded = await agentSettings.getReflectionSettings({
      agentId: "agent-1",
      conversationId: "conv-1",
    });
    expect(request).toHaveBeenCalledWith("get_reflection_settings", {
      runtime: { agent_id: "agent-1", conversation_id: "conv-1" },
    });
    expect(loaded).toEqual({
      trigger: "step-count",
      stepCount: 25,
      merge: "explicit",
    });

    request.mockResolvedValueOnce({
      type: "set_reflection_settings_response",
      success: true,
      scope: "both",
      reflection_settings: {
        agent_id: "agent-1",
        trigger: "step-count",
        step_count: 25,
        merge: "auto",
        merge_instructions: "",
      },
    });

    const saved = await agentSettings.setReflectionSettings({
      agentId: "agent-1",
      conversationId: "conv-1",
      settings: {
        trigger: "step-count",
        stepCount: 25,
        merge: "auto",
      },
    });
    expect(request).toHaveBeenCalledWith("set_reflection_settings", {
      runtime: { agent_id: "agent-1", conversation_id: "conv-1" },
      settings: {
        trigger: "step-count",
        step_count: 25,
        merge: "auto",
      },
      scope: "both",
    });
    expect(saved).toEqual({
      trigger: "step-count",
      stepCount: 25,
      merge: "auto",
    });
  });
});
