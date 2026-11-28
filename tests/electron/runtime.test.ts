import { describe, expect, it, vi } from "vitest";
import type { ConnectionConfig } from "../../src/electron/libs/settings";
import type { ExecutionMode } from "../../src/electron/types";

vi.mock("electron", () => ({
  app: { getPath: () => "" },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: (v: string) => Buffer.from(v),
    decryptString: (v: Buffer) => v.toString(),
  },
  nativeImage: {
    createFromPath: vi.fn(),
    createFromBuffer: vi.fn(),
  },
}));

const { selectConnectionTarget, selectControlTarget, remoteEnvControlUrl } = await import("../../src/electron/libs/runtime");

describe("selectConnectionTarget", () => {
  const remoteConfig: ConnectionConfig = {
    backend: "remote",
    serverUrl: "ws://192.168.68.71:4500",
    serverToken: "secret-token",
    apiKey: "",
    apiBaseUrl: "",
  };

  it.each<ExecutionMode>(["local", "remote-env", "cloud-only"])(
    "selects remote target regardless of executionMode=%s",
    (mode) => {
      expect(selectConnectionTarget(remoteConfig, mode)).toEqual({
        kind: "remote",
        serverUrl: "ws://192.168.68.71:4500",
        serverToken: "secret-token",
        detail: "ws://192.168.68.71:4500",
      });
    },
  );

  it("selects cloud targets and explicit fallback labels when backend is not remote", () => {
    const cloudConfig: ConnectionConfig = {
      backend: "cloud",
      serverUrl: "",
      serverToken: "",
      apiKey: "sk-let-1",
      apiBaseUrl: "",
    };
    const localConfig: ConnectionConfig = {
      backend: "local",
      serverUrl: "",
      serverToken: "",
      apiKey: "",
      apiBaseUrl: "",
    };

    expect(selectConnectionTarget(cloudConfig, "local")).toMatchObject({
      kind: "app-server",
      harnessBackend: "api",
      detail: "Letta Cloud",
    });
    expect(selectConnectionTarget(cloudConfig, "remote-env")).toMatchObject({
      kind: "remote-env",
      detail: "Letta Cloud (via this machine's remote registration)",
    });
    expect(selectConnectionTarget(cloudConfig, "cloud-only")).toMatchObject({
      kind: "cloud-only",
      detail: "Letta Cloud (cloud-only)",
    });
    expect(selectConnectionTarget(localConfig, "local")).toMatchObject({
      kind: "app-server",
      harnessBackend: "local",
      detail: "This computer",
    });
    expect(selectConnectionTarget(localConfig, "cloud-only")).toMatchObject({
      kind: "cloud-only",
      detail: "Letta Cloud (cloud-only fallback)",
    });
  });
});

describe("selectControlTarget", () => {
  it("resolves control target per connection target kind", () => {
    expect(
      selectControlTarget(
        {
          kind: "app-server",
          harnessBackend: "local",
          apiKey: "",
          apiBaseUrl: "",
          detail: "This computer",
        },
        { url: "ws://127.0.0.1:41234" },
      ),
    ).toEqual({ url: "ws://127.0.0.1:41234" });

    expect(
      selectControlTarget(
        {
          kind: "remote",
          serverUrl: "ws://192.168.68.71:4500",
          serverToken: "secret-token",
          detail: "ws://192.168.68.71:4500",
        },
        null,
      ),
    ).toEqual({ url: "ws://192.168.68.71:4500", authToken: "secret-token" });

    expect(
      selectControlTarget(
        {
          kind: "cloud-only",
          apiKey: "sk-let-1",
          apiBaseUrl: "",
          detail: "Letta Cloud (cloud-only)",
        },
        null,
      ),
    ).toBeNull();

    expect(
      selectControlTarget(
        {
          kind: "remote-env",
          apiKey: "sk-let-1",
          apiBaseUrl: "",
          detail: "Letta Cloud (via this machine's remote registration)",
        },
        null,
        { kind: "none" },
      ),
    ).toBeNull();

    const expectedUrl = remoteEnvControlUrl("conn-123", "", "sk-let-1");
    expect(expectedUrl).toBe(
      "wss://api.letta.com/v1/environments/conn-123/status/ws?conversationId=default&channel=stream&token=sk-let-1",
    );

    expect(
      selectControlTarget(
        {
          kind: "remote-env",
          apiKey: "sk-let-1",
          apiBaseUrl: "",
          detail: "Letta Cloud (via this machine's remote registration)",
        },
        null,
        { kind: "adopted", connectionId: "conn-123" },
      ),
    ).toEqual({ url: expectedUrl });

    expect(
      selectControlTarget(
        {
          kind: "remote-env",
          apiKey: "sk-let-1",
          apiBaseUrl: "https://custom.letta.example",
          detail: "Letta Cloud (via this machine's remote registration)",
        },
        null,
        { kind: "owned", connectionId: "conn-456" },
      ),
    ).toEqual({
      url: "wss://custom.letta.example/v1/environments/conn-456/status/ws?conversationId=default&channel=stream&token=sk-let-1",
    });
  });
});
