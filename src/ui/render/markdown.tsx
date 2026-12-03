import { Children, isValidElement, memo, useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { CheckIcon, CopyIcon } from "../components/icons";

const COPY_FEEDBACK_MS = 1_500;

/** Extract the declared fence language from a `<pre>`'s `<code>` child, if any. */
function extractCodeLanguage(children: ReactNode): string | null {
  for (const child of Children.toArray(children)) {
    if (!isValidElement<{ className?: string }>(child)) continue;
    const className = child.props?.className;
    if (typeof className !== "string") continue;
    const match = /\blanguage-([^\s]+)/.exec(className);
    if (match?.[1]) return match[1];
  }
  return null;
}

/** Normalize raw `<pre>` textContent for clipboard copy (strips only the parser's trailing newline). */
function normalizeCodeBlockText(raw: string): string {
  return raw.replace(/\r?\n$/, "");
}

type CodeBlockPreProps = ComponentPropsWithoutRef<"pre"> & {
  node?: unknown;
};

export function CodeBlockPre({ children, className, node: _node, ...rest }: CodeBlockPreProps) {
  void _node;
  const preRef = useRef<HTMLPreElement>(null);
  const timerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);
  const language = extractCodeLanguage(children);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopy = () => {
    const code = normalizeCodeBlockText(preRef.current?.textContent ?? "");
    const writeText = navigator.clipboard?.writeText;
    if (typeof writeText !== "function") {
      console.warn("[copy] clipboard API is unavailable for code block copy.");
      return;
    }
    void navigator.clipboard
      .writeText(code)
      .then(() => {
        setCopied(true);
        if (timerRef.current !== null) window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          setCopied(false);
          timerRef.current = null;
        }, COPY_FEEDBACK_MS);
      })
      .catch((error: unknown) => {
        console.warn("[copy] failed to copy code block:", error);
      });
  };

  return (
    <div className="mt-3 first:mt-7 max-w-full overflow-hidden rounded-xl border border-border bg-surface-tertiary">
      {/* Header sits on the same surface as the block body so it reads as part of
          the message rather than a darker bar bolted on top. */}
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-xs text-muted">
        {language ? <span className="truncate font-mono">{language}</span> : null}
        <button
          type="button"
          aria-label={language ? `Copy ${language} code` : "Copy code"}
          title={copied ? "Copied" : "Copy code"}
          onMouseDown={(event) => event.preventDefault()}
          onClick={handleCopy}
          className={`ml-auto inline-flex h-6 w-[72px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md border border-transparent text-xs transition-colors hover:border-border hover:bg-surface-hover hover:text-ink-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 focus-visible:ring-offset-surface-tertiary ${
            copied ? "text-ink-900" : "text-muted"
          }`}
        >
          {copied ? (
            <>
              <CheckIcon className="h-3.5 w-3.5 shrink-0 text-success" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <CopyIcon className="h-3.5 w-3.5 shrink-0" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre
        ref={preRef}
        className={`max-w-full overflow-x-auto p-3 text-[13px] leading-relaxed text-ink-800 ${className ?? ""}`.trim()}
        {...rest}
      >
        {children}
      </pre>
    </div>
  );
}

// Raw HTML in agent output is deliberately not rendered: it is shown as text.
function MDContent({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeHighlight]}
      components={{
        h1: (props) => <h1 className="mt-4 text-xl font-semibold text-ink-900" {...props} />,
        h2: (props) => <h2 className="mt-4 text-lg font-semibold text-ink-900" {...props} />,
        h3: (props) => <h3 className="mt-3 text-base font-semibold text-ink-800" {...props} />,
        p: (props) => <p className="mt-2 leading-relaxed text-ink-800 first:mt-0" {...props} />,
        ul: (props) => <ul className="mt-2 ml-5 grid list-disc gap-1" {...props} />,
        ol: (props) => <ol className="mt-2 ml-5 grid list-decimal gap-1" {...props} />,
        li: (props) => <li className="min-w-0 text-ink-800" {...props} />,
        strong: (props) => <strong className="font-semibold text-ink-900" {...props} />,
        a: (props) => (
          <a
            className="text-accent underline underline-offset-2 hover:opacity-80"
            target="_blank"
            rel="noreferrer"
            {...props}
          />
        ),
        blockquote: (props) => (
          <blockquote className="mt-2 border-l-2 border-border pl-3 text-ink-600" {...props} />
        ),
        table: (props) => (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse text-sm" {...props} />
          </div>
        ),
        th: (props) => (
          <th className="border-b border-border px-2 py-1.5 text-left font-semibold" {...props} />
        ),
        td: (props) => <td className="border-b border-border px-2 py-1.5 align-top" {...props} />,
        pre: CodeBlockPre,
        code: ({ children, className, ...rest }) => {
          const isBlock = /language-/.test(className ?? "") || String(children).includes("\n");
          return isBlock ? (
            <code className={`${className ?? ""} font-mono`} {...rest}>
              {children}
            </code>
          ) : (
            <code
              className="rounded bg-surface-tertiary px-1.5 py-0.5 font-mono text-[0.9em] text-ink-900"
              {...rest}
            >
              {children}
            </code>
          );
        },
      }}
    >
      {text}
    </ReactMarkdown>
  );
}

export default memo(MDContent);
