import { Fragment, useMemo, type ReactNode } from "react";

import { cx } from "~/lib/format";
import { openExternal, safeHttpUrl } from "~/lib/external";
import { parseBlocks, parseInline, type Block, type Inline } from "./markdown";

export interface ChatMarkdownRenderers {
  /** `[S:id]` citation badge. */
  readonly cite: (id: string) => ReactNode;
  /** `[M:id:pN]` material page pill. */
  readonly material: (materialId: string, page: number) => ReactNode;
  /** Copy control on a finished code block. Optional so the iPad doesn't ship the desktop's tooltip kit. */
  readonly copyCode?: ((code: string) => ReactNode) | undefined;
}

function InlineNodes({ nodes, r }: { readonly nodes: ReadonlyArray<Inline>; readonly r: ChatMarkdownRenderers }) {
  return (
    <>
      {nodes.map((n, i) => {
        switch (n.type) {
          case "text":
            return <Fragment key={i}>{n.text}</Fragment>;
          case "code":
            return <code key={i}>{n.text}</code>;
          case "strong":
            return (
              <strong key={i} className="font-semibold text-fg">
                <InlineNodes nodes={n.children} r={r} />
              </strong>
            );
          case "em":
            return (
              <em key={i}>
                <InlineNodes nodes={n.children} r={r} />
              </em>
            );
          case "del":
            return (
              <del key={i} className="text-fg-subtle">
                <InlineNodes nodes={n.children} r={r} />
              </del>
            );
          case "link": {
            const href = safeHttpUrl(n.href);
            if (!href) return <InlineNodes key={i} nodes={n.children} r={r} />;
            return (
              <a
                key={i}
                href={href}
                title={href}
                onClick={(e) => {
                  e.preventDefault();
                  openExternal(href);
                }}
                className="break-words text-brand-ink underline decoration-brand/40 underline-offset-2 transition-colors hover:decoration-brand"
              >
                <InlineNodes nodes={n.children} r={r} />
              </a>
            );
          }
          case "cite":
            return <Fragment key={i}>{r.cite(n.id)}</Fragment>;
          case "material":
            return <Fragment key={i}>{r.material(n.materialId, n.page)}</Fragment>;
          default:
            return null;
        }
      })}
    </>
  );
}

function Text({ text, r }: { readonly text: string; readonly r: ChatMarkdownRenderers }) {
  const nodes = useMemo(() => parseInline(text), [text]);
  return <InlineNodes nodes={nodes} r={r} />;
}

/** Fenced code: language on the left, copy on the right. Styled after t3code MarkdownCodeBlock (MIT). */
function CodeBlock({ lang, code, streaming, r }: { readonly lang: string; readonly code: string; readonly streaming: boolean; readonly r: ChatMarkdownRenderers }) {
  return (
    <div dir="ltr" className="overflow-hidden rounded-lg border border-line bg-surface-2" data-language={lang || undefined}>
      <div className="flex h-7 items-center justify-between gap-2 pl-3 pr-1 select-none">
        <span className="truncate font-mono text-2xs text-fg-subtle">{lang || "text"}</span>
        {!streaming && r.copyCode?.(code)}
      </div>
      <pre className="m-0! rounded-none! border-0! bg-transparent! px-3! pt-0! pb-2.5!">{code}</pre>
    </div>
  );
}

function BlockNode({ block, r, streaming }: { readonly block: Block; readonly r: ChatMarkdownRenderers; readonly streaming: boolean }) {
  switch (block.type) {
    case "paragraph":
      return (
        <p className="whitespace-pre-line">
          <Text text={block.text} r={r} />
        </p>
      );
    case "heading":
      return (
        <p role="heading" aria-level={Math.min(6, block.level + 2)} className={cx("pt-1 font-semibold text-fg", block.level <= 2 ? "text-[0.95rem]" : "text-[0.9rem]")}>
          <Text text={block.text} r={r} />
        </p>
      );
    case "code":
      return <CodeBlock lang={block.lang} code={block.code} streaming={streaming && !block.closed} r={r} />;
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag
          start={block.ordered && block.start !== 1 ? block.start : undefined}
          className={cx("space-y-1 pl-5 marker:text-fg-subtle", block.ordered ? "list-decimal" : "list-disc")}
        >
          {block.items.map((item, i) => (
            <li key={i} className="pl-0.5">
              <span className="whitespace-pre-line">
                <Text text={item.text} r={r} />
              </span>
              {item.children.length > 0 && (
                <div className="mt-1 space-y-1">
                  {item.children.map((child, ci) => (
                    <BlockNode key={ci} block={child} r={r} streaming={streaming} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </Tag>
      );
    }
    case "table":
      return (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="w-full border-collapse text-[0.8125rem]">
            <thead className="bg-surface-2">
              <tr>
                {block.header.map((h, i) => (
                  <th key={i} style={{ textAlign: block.align[i] ?? "left" }} className="border-b border-line px-2.5 py-1.5 font-semibold text-fg">
                    <Text text={h} r={r} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, ri) => (
                <tr key={ri} className="border-t border-line first:border-t-0">
                  {row.map((cell, ci) => (
                    <td key={ci} style={{ textAlign: block.align[ci] ?? "left" }} className="px-2.5 py-1.5 align-top tabular-nums">
                      <Text text={cell} r={r} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "quote":
      return (
        <blockquote className="space-y-2 border-l-2 border-line-strong pl-3 text-fg-muted">
          {block.blocks.map((b, i) => (
            <BlockNode key={i} block={b} r={r} streaming={streaming} />
          ))}
        </blockquote>
      );
    case "hr":
      return <hr className="border-line" />;
    default:
      return null;
  }
}

/** An assistant answer: safe markdown subset, never raw HTML. */
export function ChatMarkdown({
  content,
  renderers,
  streaming = false,
  className,
}: {
  readonly content: string;
  readonly renderers: ChatMarkdownRenderers;
  readonly streaming?: boolean;
  readonly className?: string;
}) {
  const blocks = useMemo(() => parseBlocks(content), [content]);
  return (
    <div className={cx("prose-chat space-y-3 text-[0.875rem] leading-[1.65] text-fg/90", streaming && "caret", className)}>
      {blocks.map((b, i) => (
        <BlockNode key={i} block={b} r={renderers} streaming={streaming} />
      ))}
    </div>
  );
}
