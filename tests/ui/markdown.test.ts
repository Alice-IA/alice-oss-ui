import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MDContent from "../../src/ui/render/markdown";
import { CopyMessageButton, TranscriptRow } from "../../src/ui/components/Transcript";
import type { ChatRow } from "../../src/ui/types";

function collectElements(
  node: ReactNode,
  out: ReactElement<Record<string, unknown>>[] = [],
): ReactElement<Record<string, unknown>>[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isValidElement<Record<string, unknown>>(node)) return out;
  out.push(node);
  if (node.props && "children" in node.props) {
    collectElements(node.props.children as ReactNode, out);
  }
  return out;
}

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'");
}

describe("MDContent code-block header and copy wrapper", () => {
  it("renders a header strip with declared language on the left and a copy button on the right, keeping <pre> scrollable separately", () => {
    const markdown = [
      "Here is a snippet:",
      "",
      "```ts",
      'const greeting = "hello";',
      "console.log(greeting);",
      "```",
    ].join("\n");

    const html = renderToStaticMarkup(createElement(MDContent, { text: markdown }));

    // Header shows the language label and a Copy button with accent focus ring.
    expect(html).toContain(">ts</span>");
    expect(html).toContain('aria-label="Copy ts code"');
    expect(html).toContain("focus-visible:ring-accent");

    // Header sits before <pre>, not inside <pre>, so horizontal scroll on <pre> does not scroll the header.
    const preIndex = html.indexOf("<pre");
    const headerBtnIndex = html.indexOf('aria-label="Copy ts code"');
    expect(headerBtnIndex).toBeGreaterThan(-1);
    expect(preIndex).toBeGreaterThan(headerBtnIndex);

    // Extracting textContent of <pre> yields ONLY the code, with no fence markers and no language line,
    // even though rehype-highlight tokenized the code into <span> elements.
    const preMatch = /<pre[^>]*>([\s\S]*?)<\/pre>/.exec(html);
    expect(preMatch).not.toBeNull();
    expect(preMatch![1]).toContain("hljs-");
    const preTextContent = stripTags(preMatch![1]!).replace(/\r?\n$/, "");
    expect(preTextContent).toBe('const greeting = "hello";\nconsole.log(greeting);');
    expect(preTextContent).not.toContain("```");
    expect(preTextContent).not.toContain("ts\n");
  });

  it("omits the language label when a fenced block declares no language, and leaves inline code unwrapped", () => {
    const markdown = [
      "Use `inlineCode()` inside prose.",
      "",
      "```",
      "plain block line 1",
      "plain block line 2",
      "```",
    ].join("\n");

    const html = renderToStaticMarkup(createElement(MDContent, { text: markdown }));

    // Only one copy button (for the fenced block), none for inline code.
    const copyButtons = html.match(/aria-label="Copy[^"]*code"/g) ?? [];
    expect(copyButtons).toEqual(['aria-label="Copy code"']);

    // Header strip must not render an empty language <span> before the button.
    const headerSegment = html.slice(html.indexOf("bg-surface-secondary"), html.indexOf("<pre"));
    expect(headerSegment).not.toContain('<span class="truncate font-mono"');
  });
});

describe("TranscriptRow message copy control", () => {
  it("passes raw markdown source (with fences, bold, backticks, and list markers) to CopyMessageButton on assistant rows", () => {
    const rawMarkdown = [
      "Follow **these** steps with `bun run check`:",
      "",
      "- Step one",
      "- Step two",
      "",
      "```bash",
      "bun run check",
      "```",
    ].join("\n");

    const row: ChatRow = { kind: "assistant", key: "assistant:1", text: rawMarkdown };
    const html = renderToStaticMarkup(
      createElement(TranscriptRow, {
        row,
        active: false,
        running: false,
        cwd: "/repo",
        showAvatar: false,
      }),
    );

    // Rendered DOM formats markdown (strong tags, no raw backtick fences), yet includes the copy button.
    expect(html).toMatch(/<strong[^>]*>these<\/strong>/);
    expect(html).not.toContain("```bash");
    expect(html).toContain('aria-label="Copy message"');

    // Inspect the actual element tree passed to AssistantMessage -> CopyMessageButton to verify raw source.
    const inner = (
      TranscriptRow as unknown as { type: (p: Record<string, unknown>) => ReactElement }
    ).type({
      row,
      active: false,
      running: false,
      cwd: "/repo",
      showAvatar: false,
    });
    const assistantTree = (inner.type as (p: Record<string, unknown>) => ReactNode)(
      inner.props as Record<string, unknown>,
    );
    const copyBtn = collectElements(assistantTree).find((el) => el.type === CopyMessageButton);
    expect(copyBtn).toBeDefined();
    expect(copyBtn!.props.text).toBe(rawMarkdown);
  });

  it("shows Copy message on user rows with text, and hides it on reasoning, tool_call, and empty streaming rows", () => {
    const userRow: ChatRow = { kind: "user", key: "u1", text: "Hello **world**" };
    const emptyStreamingAssistant: ChatRow = { kind: "assistant", key: "a-empty", text: "" };
    const imageOnlyUser: ChatRow = {
      kind: "user",
      key: "u-img",
      text: "",
      missingAttachmentCount: 1,
    };
    const reasoningRow: ChatRow = { kind: "reasoning", key: "r1", text: "Internal thought" };
    const toolRow: ChatRow = {
      kind: "tool_call",
      key: "t1",
      toolCallId: "tc1",
      toolName: "Bash",
      toolInput: { command: "ls" },
      status: "complete",
      result: { content: "ok", isError: false },
    };

    expect(
      renderToStaticMarkup(
        createElement(TranscriptRow, { row: userRow, active: false, running: false, cwd: "/repo" }),
      ),
    ).toContain('aria-label="Copy message"');

    expect(
      renderToStaticMarkup(
        createElement(TranscriptRow, {
          row: emptyStreamingAssistant,
          active: true,
          running: true,
          cwd: "/repo",
          showAvatar: false,
        }),
      ),
    ).not.toContain('aria-label="Copy message"');

    expect(
      renderToStaticMarkup(
        createElement(TranscriptRow, {
          row: imageOnlyUser,
          active: false,
          running: false,
          cwd: "/repo",
        }),
      ),
    ).not.toContain('aria-label="Copy message"');

    expect(
      renderToStaticMarkup(
        createElement(TranscriptRow, {
          row: reasoningRow,
          active: false,
          running: false,
          cwd: "/repo",
          showAvatar: false,
        }),
      ),
    ).not.toContain('aria-label="Copy message"');

    expect(
      renderToStaticMarkup(
        createElement(TranscriptRow, {
          row: toolRow,
          active: false,
          running: false,
          cwd: "/repo",
          showAvatar: false,
        }),
      ),
    ).not.toContain('aria-label="Copy message"');
  });

  it("renders per-message <time> with full-date title when showTimestamp is true, and hides it on empty/reasoning/tool rows", () => {
    const iso = "2026-11-30T15:47:00.000Z";
    const userHtml = renderToStaticMarkup(
      createElement(TranscriptRow, {
        row: { kind: "user", key: "u1", text: "Hi", date: iso },
        active: false,
        running: false,
        cwd: "/repo",
        showTimestamp: true,
      }),
    );
    expect(userHtml).toContain(`<time dateTime="${iso}"`);
    expect(userHtml).toContain("text-right text-[11px] leading-none text-muted tabular-nums");
    expect(userHtml).toMatch(/title="[^"]*2026[^"]*"/);

    const assistantHtml = renderToStaticMarkup(
      createElement(TranscriptRow, {
        row: { kind: "assistant", key: "a1", text: "Hello", date: iso },
        active: false,
        running: false,
        cwd: "/repo",
        showAvatar: false,
        showTimestamp: true,
      }),
    );
    expect(assistantHtml).toContain(`<time dateTime="${iso}"`);
    expect(assistantHtml).toContain("text-left text-[11px] leading-none text-muted tabular-nums");

    const omittedHtml = renderToStaticMarkup(
      createElement(TranscriptRow, {
        row: { kind: "assistant", key: "a1", text: "Hello", date: iso },
        active: false,
        running: false,
        cwd: "/repo",
        showAvatar: false,
        showTimestamp: false,
      }),
    );
    expect(omittedHtml).not.toContain("<time");

    const emptyStreamingHtml = renderToStaticMarkup(
      createElement(TranscriptRow, {
        row: { kind: "assistant", key: "a-empty", text: "", date: iso },
        active: true,
        running: true,
        cwd: "/repo",
        showAvatar: false,
        showTimestamp: true,
      }),
    );
    expect(emptyStreamingHtml).not.toContain("<time");

    const reasoningHtml = renderToStaticMarkup(
      createElement(TranscriptRow, {
        row: { kind: "reasoning", key: "r1", text: "Thinking", date: iso },
        active: false,
        running: false,
        cwd: "/repo",
        showAvatar: false,
        showTimestamp: true,
      }),
    );
    expect(reasoningHtml).not.toContain("<time");
  });
});
