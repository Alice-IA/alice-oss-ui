import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hookState = vi.hoisted(() => ({
  states: [] as unknown[],
  refs: [] as Array<{ current: unknown }>,
  stateIndex: 0,
  refIndex: 0,
}));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => {
      const idx = hookState.stateIndex++;
      if (!(idx in hookState.states)) {
        hookState.states[idx] = typeof initial === "function" ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        hookState.states[idx] =
          typeof next === "function" ? (next as (prev: T) => T)(hookState.states[idx] as T) : next;
      };
      return [hookState.states[idx] as T, setState] as const;
    },
    useRef: <T,>(initial: T) => {
      const idx = hookState.refIndex++;
      if (!(idx in hookState.refs)) {
        hookState.refs[idx] = { current: initial };
      }
      return hookState.refs[idx] as { current: T };
    },
    useEffect: () => undefined,
  };
});

import { CodeBlockPre } from "../../src/ui/render/markdown";
import { CopyMessageButton } from "../../src/ui/components/Transcript";

function resetHooks() {
  hookState.states.length = 0;
  hookState.refs.length = 0;
  hookState.stateIndex = 0;
  hookState.refIndex = 0;
}

function beginRender() {
  hookState.stateIndex = 0;
  hookState.refIndex = 0;
}

function collectText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (isValidElement<{ children?: ReactNode }>(node)) return collectText(node.props.children);
  return "";
}

function findElement(
  node: ReactNode,
  predicate: (el: ReactElement<Record<string, unknown>>) => boolean,
): ReactElement<Record<string, unknown>> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const hit = findElement(child, predicate);
      if (hit) return hit;
    }
    return undefined;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return undefined;
  if (predicate(node)) return node;
  return findElement(node.props.children as ReactNode, predicate);
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("copy controls interactive clipboard behavior", () => {
  let writeText: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetHooks();
    writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    vi.stubGlobal("window", {
      bridge: { platform: "win32" },
      setTimeout: (...args: Parameters<typeof setTimeout>) => globalThis.setTimeout(...args),
      clearTimeout: (...args: Parameters<typeof clearTimeout>) => globalThis.clearTimeout(...args),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("copies raw markdown text verbatim from CopyMessageButton, flips to Copied, and resets after ~1.5s", async () => {
    vi.useFakeTimers();
    const rawMessage = "Use **bold**, `code`, and:\n\n```ts\nconst x = 1;\n```";

    beginRender();
    const button = CopyMessageButton({ text: rawMessage });
    expect(button.props["aria-label"]).toBe("Copy message");

    // mousedown prevents disturbing active selection or scrolling
    const preventDefault = vi.fn();
    (button.props.onMouseDown as (e: { preventDefault: () => void }) => void)({ preventDefault });
    expect(preventDefault).toHaveBeenCalledOnce();

    // click copies raw markdown verbatim
    (button.props.onClick as () => void)();
    await Promise.resolve();

    expect(writeText).toHaveBeenCalledWith(rawMessage);

    beginRender();
    const copiedButton = CopyMessageButton({ text: rawMessage });
    // The control is icon-only now, so the state is carried by the title.
    expect(copiedButton.props.title).toBe("Copied");

    vi.advanceTimersByTime(1_500);
    beginRender();
    const resetButton = CopyMessageButton({ text: rawMessage });
    expect(resetButton.props["aria-label"]).toBe("Copy message");
  });

  it("copies only the <pre> textContent from CodeBlockPre (no fence markers or language line) across highlighted spans", async () => {
    beginRender();
    const highlightedCode = createElement(
      "code",
      { className: "hljs language-ts font-mono" },
      createElement("span", { className: "hljs-keyword" }, "export"),
      " ",
      createElement("span", { className: "hljs-keyword" }, "const"),
      " n = ",
      createElement("span", { className: "hljs-number" }, "42"),
      ";\n",
    );
    const tree = CodeBlockPre({ children: highlightedCode });

    const preEl = findElement(tree, (el) => el.type === "pre");
    expect(preEl).toBeDefined();
    // Simulate browser attaching DOM element with textContent to preRef
    const preRef = preEl!.props.ref as { current: unknown } | undefined;
    expect(preRef).toBeDefined();
    preRef!.current = { textContent: collectText(preEl!.props.children as ReactNode) };

    const button = findElement(tree, (el) => el.type === "button");
    expect(button).toBeDefined();
    expect(button!.props["aria-label"]).toBe("Copy ts code");

    (button!.props.onClick as () => void)();
    await flush();

    expect(writeText).toHaveBeenCalledWith("export const n = 42;");

    beginRender();
    const afterTree = CodeBlockPre({
      children: createElement(
        "code",
        { className: "hljs language-ts font-mono" },
        "export const n = 42;\n",
      ),
    });
    const afterBtn = findElement(afterTree, (el) => el.type === "button");
    expect(collectText(afterBtn)).toBe("Copied");
  });

  it("stays neutral and logs a single console.warn when navigator.clipboard.writeText rejects", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    writeText.mockRejectedValue(new Error("Clipboard permission denied"));

    // Message copy failure
    beginRender();
    const msgBtn = CopyMessageButton({ text: "hello" });
    (msgBtn.props.onClick as () => void)();
    await flush();

    expect(warnSpy).toHaveBeenCalledTimes(1);
    beginRender();
    expect(CopyMessageButton({ text: "hello" }).props["aria-label"]).toBe("Copy message");

    // Code block copy failure
    resetHooks();
    beginRender();
    const blockTree = CodeBlockPre({
      children: createElement("code", { className: "language-bash" }, "echo hi\n"),
    });
    const preEl = findElement(blockTree, (el) => el.type === "pre");
    const preRef = preEl!.props.ref as { current: unknown } | undefined;
    preRef!.current = { textContent: "echo hi\n" };
    const codeBtn = findElement(blockTree, (el) => el.type === "button");
    (codeBtn!.props.onClick as () => void)();
    await flush();

    expect(warnSpy).toHaveBeenCalledTimes(2);
    beginRender();
    const afterBlock = CodeBlockPre({
      children: createElement("code", { className: "language-bash" }, "echo hi\n"),
    });
    expect(collectText(findElement(afterBlock, (el) => el.type === "button"))).toBe("Copy");
  });
});

