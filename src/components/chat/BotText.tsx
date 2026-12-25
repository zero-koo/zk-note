/**
 * What the 봇 wrote, with its Markdown shown as formatting (zk-note#63).
 *
 * It is not to be trusted: the 봇 repeats what it read in 노트 and on the web.
 * So it becomes the elements below and nothing else. HTML in it stays text,
 * no image is fetched, and a link leads only to an address that is safe to
 * open, which it says when pointed at.
 */

import { type ReactElement, type ReactNode, useMemo } from "react";
import { noop } from "~/lib/noop.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { markdownToBlocks, overflowProblem } from "../../../convex/markdownRead.ts";
import type { DocNode } from "../../../convex/noteDoc.ts";
import { FOCUS_RING } from "../layout/ui.ts";
import { eachPlace } from "../ui/each-place.tsx";
import { AsWritten } from "./AsWritten.tsx";

/** More than any answer to read has. A table of empty cells makes 65,000 of a text the 봇 may send, and stops the app. */
const MOST_NODES = 5000;

export function BotText({ text }: { text: string }): ReactElement {
  const blocks = useMemo(() => readable(text), [text]);
  if (blocks === null) {
    return <AsWritten text={text} />;
  }
  return (
    <div className="flex flex-col gap-[8px] text-[14px] leading-[1.7] break-words">
      <Blocks nodes={blocks} />
    </div>
  );
}

/** Null for what is better read as it was written: too much of it, or a table that would leave words out. */
function readable(text: string): DocNode[] | null {
  const blocks = markdownToBlocks(text);
  let left = MOST_NODES;
  const fits = (nodes: DocNode[]): boolean =>
    nodes.every(({ content }) => {
      left -= 1;
      return left >= 0 && (content === undefined || fits(content));
    });
  return fits(blocks) && overflowProblem(text) === null ? blocks : null;
}

const keyed = (nodes: DocNode[] | undefined, show: (node: DocNode) => ReactNode): ReactNode =>
  nodes && eachPlace(nodes, show);

function Blocks({ nodes }: { nodes: DocNode[] | undefined }): ReactNode {
  return keyed(nodes, (node) => <Block node={node} />);
}

const LIST = "flex flex-col gap-[4px] pl-[22px]";

function headingFor(level: number): "h3" | "h4" | "h5" {
  if (level <= 1) {
    return "h3";
  }
  return level === 2 ? "h4" : "h5";
}

function Block({ node }: { node: DocNode }): ReactNode {
  const { type, attrs = {}, content } = node;
  switch (type) {
    case "paragraph":
      return (
        <p className="whitespace-pre-wrap">
          <Inline nodes={content} />
        </p>
      );
    case "heading": {
      // Under the panel's own heading.
      const Heading = headingFor(Number(attrs.level));
      return (
        <Heading className="mt-[8px] text-[15px] font-semibold first:mt-0">
          <Inline nodes={content} />
        </Heading>
      );
    }
    case "bulletList":
      return (
        <ul className={`list-disc ${LIST}`}>
          <Blocks nodes={content} />
        </ul>
      );
    case "orderedList":
      return (
        <ol start={Number(attrs.start ?? 1)} className={`list-decimal ${LIST}`}>
          <Blocks nodes={content} />
        </ol>
      );
    case "listItem":
      return (
        <li className={typeof attrs.checked === "boolean" ? "relative list-none" : undefined}>
          {typeof attrs.checked === "boolean" && (
            <span role="img" aria-label={attrs.checked ? "끝남" : "안 끝남"} className="absolute -left-[20px] text-muted">
              {attrs.checked ? "☑" : "☐"}
            </span>
          )}
          <div className="flex flex-col gap-[4px]">
            <Blocks nodes={content} />
          </div>
        </li>
      );
    case "blockquote":
      return (
        <blockquote className="flex flex-col gap-[8px] border-l border-border-strong pl-[14px] text-muted">
          <Blocks nodes={content} />
        </blockquote>
      );
    case "codeBlock":
      return (
        <pre className="overflow-x-auto rounded-lg bg-code-bg px-[14px] py-[10px] font-mono text-[13px] leading-[1.65]">
          <code>{content?.[0]?.text}</code>
        </pre>
      );
    case "horizontalRule":
      return <hr />;
    case "table":
      return (
        <div className="overflow-x-auto">
          <table className="border-collapse text-[13px]">
            <tbody>
              <Blocks nodes={content} />
            </tbody>
          </table>
        </div>
      );
    case "tableRow":
      return (
        <tr>
          <Blocks nodes={content} />
        </tr>
      );
    case "tableHeader":
    case "tableCell": {
      const isHeader = type === "tableHeader";
      const Cell = isHeader ? "th" : "td";
      return (
        <Cell
          scope={isHeader ? "col" : undefined}
          style={{ textAlign: ALIGN[String(attrs.align)] ?? "left" }}
          className={`min-w-[64px] border px-[10px] py-[5px] align-top ${isHeader ? "bg-sidebar font-semibold" : ""}`}
        >
          <Blocks nodes={content} />
        </Cell>
      );
    }
    default:
      return null;
  }
}

const ALIGN: Record<string, "left" | "center" | "right"> = { left: "left", center: "center", right: "right" };

function Inline({ nodes }: { nodes: DocNode[] | undefined }): ReactNode {
  return keyed(nodes, (node) => {
    if (node.type === "hardBreak") {
      return <br />;
    }
    if (node.type === "wikiLink") {
      return marked(node, `[[${String(node.attrs?.target)}]]`);
    }
    // Fetching it would tell its server that the answer was read, and could carry words from a 노트 out in its address.
    if (node.type === "image") {
      const { src, alt } = node.attrs ?? {};
      const name = String(alt || src);
      return marked(
        node,
        node.marks?.some(({ type }) => type === "link") ? name : <BotLink href={String(src)}>{name}</BotLink>,
      );
    }
    return marked(node, node.text);
  });
}

function marked({ marks = [] }: DocNode, text: ReactNode): ReactNode {
  let shown = text;
  for (const { type, attrs } of [...marks].reverse()) {
    if (type === "bold") {
      shown = <strong className="font-semibold">{shown}</strong>;
    } else if (type === "italic") {
      shown = <em>{shown}</em>;
    } else if (type === "strike") {
      shown = <s>{shown}</s>;
    } else if (type === "underline") {
      shown = <u>{shown}</u>;
    } else if (type === "code") {
      shown = <code className="rounded-sm bg-code-bg px-[0.35em] py-[0.1em] font-mono text-[0.86em]">{shown}</code>;
    } else if (type === "link") {
      shown = <BotLink href={String(attrs?.href)}>{shown}</BotLink>;
    }
  }
  return shown;
}

const SAFE_SCHEMES = ["http:", "https:", "mailto:"];

/** The address as the browser reads it, or null for one not to open. */
function safeAddress(href: string): string | null {
  const url = URL.canParse(href) ? new URL(href) : null;
  return url !== null && SAFE_SCHEMES.includes(url.protocol) ? url.href : null;
}

function BotLink({ href, children }: { href: string; children: ReactNode }): ReactNode {
  const platform = usePlatform();
  const address = safeAddress(href);
  if (address === null) {
    return (
      <>
        {children} ({href})
      </>
    );
  }
  return (
    <a
      href={address}
      title={address}
      rel="noopener noreferrer nofollow"
      onClick={(e) => {
        e.preventDefault();
        void platform.openExternal(address).catch(noop);
      }}
      className={`rounded-sm break-all text-accent-fg underline ${FOCUS_RING}`}
    >
      {children}
    </a>
  );
}
