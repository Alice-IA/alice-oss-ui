import { beforeEach, describe, expect, it, vi } from "vitest";

const request = vi.fn();
vi.mock("../../src/electron/libs/control", () => ({ request }));

const files = await import("../../src/electron/libs/files");

beforeEach(() => {
  request.mockReset();
});

describe("listDirectory", () => {
  it("maps options to list_in_directory wire format and returns the raw server shape", async () => {
    request.mockResolvedValue({
      type: "list_in_directory_response",
      request_id: "req-1",
      path: "/workspace",
      folders: [".git", "src"],
      files: ["README.md", "logo.png"],
      hasMore: true,
      total: 250,
      success: true,
    });

    const result = await files.listDirectory("/workspace", {
      includeFiles: true,
      limit: 200,
      offset: 0,
    });

    expect(request).toHaveBeenCalledWith("list_in_directory", {
      path: "/workspace",
      include_files: true,
      limit: 200,
      offset: 0,
    });
    expect(result).toEqual({
      path: "/workspace",
      folders: [".git", "src"],
      files: ["README.md", "logo.png"],
      hasMore: true,
      total: 250,
      success: true,
    });
  });

  it("omits optional fields when not supplied or returned", async () => {
    request.mockResolvedValue({
      type: "list_in_directory_response",
      path: "/workspace",
      folders: ["docs"],
      hasMore: false,
      success: true,
    });

    const result = await files.listDirectory("/workspace");
    expect(request).toHaveBeenCalledWith("list_in_directory", { path: "/workspace" });
    expect(result).toEqual({
      path: "/workspace",
      folders: ["docs"],
      hasMore: false,
      success: true,
    });
  });

  it("surfaces server error string when success is false", async () => {
    request.mockResolvedValue({
      type: "list_in_directory_response",
      path: "/missing",
      folders: [],
      hasMore: false,
      success: false,
      error: "ENOENT: no such file or directory, scandir '/missing'",
    });

    await expect(files.listDirectory("/missing")).rejects.toThrow(
      "ENOENT: no such file or directory, scandir '/missing'",
    );
  });

  it("surfaces fallback error when success is false without an error string", async () => {
    request.mockResolvedValue({
      type: "list_in_directory_response",
      path: "/missing",
      folders: [],
      hasMore: false,
      success: false,
    });

    await expect(files.listDirectory("/missing")).rejects.toThrow("Failed to list /missing.");
  });
});

describe("readTextFile and readBinaryFile", () => {
  it("reads UTF-8 text files via read_file", async () => {
    request.mockResolvedValue({
      type: "read_file_response",
      path: "/workspace/hello.txt",
      content: "hello world\n",
      encoding: "utf8",
      success: true,
    });

    await expect(files.readTextFile("/workspace/hello.txt")).resolves.toBe("hello world\n");
    expect(request).toHaveBeenCalledWith("read_file", {
      path: "/workspace/hello.txt",
      encoding: "utf8",
    });
  });

  it("reads base64 binary files via read_file", async () => {
    request.mockResolvedValue({
      type: "read_file_response",
      path: "/workspace/logo.png",
      content: "iVBORw0KGgo=",
      encoding: "base64",
      success: true,
    });

    await expect(files.readBinaryFile("/workspace/logo.png")).resolves.toBe("iVBORw0KGgo=");
    expect(request).toHaveBeenCalledWith("read_file", {
      path: "/workspace/logo.png",
      encoding: "base64",
    });
  });

  it("surfaces server errors on read failure", async () => {
    request.mockResolvedValue({
      type: "read_file_response",
      path: "/workspace/huge.png",
      content: null,
      encoding: "base64",
      success: false,
      error: "File too large for base64 read (max 10MB)",
    });

    await expect(files.readBinaryFile("/workspace/huge.png")).rejects.toThrow(
      "File too large for base64 read (max 10MB)",
    );
  });
});
