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

const { selectConnectionTarget } = await import("../../src/electron/libs/runtime");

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
