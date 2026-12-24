/**
 * What the 봇 wrote, with its Markdown shown as formatting (zk-note#63).
 *
 * It is not to be trusted: the 봇 repeats what it read in 노트 and on the web.
 * So it becomes the elements below and nothing else. HTML in it stays text,
 * no image is fetched, and a link leads only to an address that is safe to
 * open, which it says when pointed at.
 */
import { Fragment, useMemo, type ReactElement, type ReactNode } from "react";
import { markdownToBlocks } from "../../../convex/markdownRead";
import type { DocNode } from "../../../convex/noteDoc";
import { usePlatform } from "~/lib/platform";
import { FOCUS_RING } from "../layout/ui";

export function BotText({ text }: { text: string }): ReactElement {
  const blocks = useMemo(() => markdownToBlocks(text), [text]);
  return (
    <div className="flex flex-col gap-[8px] text-[14px] leading-[1.7] break-words">
      <Blocks nodes={blocks} />
    </div>
  );
}

const keyed = (nodes: DocNode[] | undefined, show: (node: DocNode) => ReactNode): ReactNode =>
  // The nodes have no name but their place, and keep no state.
  nodes?.map((node, i) => <Fragment key={i}>{show(node)}</Fragment>);

function Blocks({ nodes }: { nodes: DocNode[] | undefined }): ReactNode {
  return keyed(nodes, (node) => <Block node={node} />);
}

const LIST = "flex flex-col gap-[4px] pl-[22px]";

function Block({ node }: { node: DocNode }): ReactNode {
  const { type, attrs = {}, content } = node;
  switch (type) {
    case "paragraph":
      return (
        <p>
          <Inline nodes={content} />
        </p>
      );
    case "heading": {
      // Under the panel's own heading.
      const Heading = Number(attrs.level) <= 1 ? "h3" : Number(attrs.level) === 2 ? "h4" : "h5";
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
    if (node.type === "hardBreak") return <br />;
    if (node.type === "wikiLink") return marked(node, `[[${String(node.attrs?.target)}]]`);
    // Fetching it would tell its server that the answer was read, and could carry words from a 노트 out in its address.
    if (node.type === "image")
      return <BotLink href={String(node.attrs?.src)}>{String(node.attrs?.alt || node.attrs?.src)}</BotLink>;
    return marked(node, node.text);
  });
}

function marked({ marks = [] }: DocNode, text: ReactNode): ReactNode {
  let shown = text;
  for (const { type, attrs } of [...marks].reverse()) {
    if (type === "bold") shown = <strong className="font-semibold">{shown}</strong>;
    else if (type === "italic") shown = <em>{shown}</em>;
    else if (type === "strike") shown = <s>{shown}</s>;
    else if (type === "underline") shown = <u>{shown}</u>;
    else if (type === "code")
      shown = <code className="rounded-sm bg-code-bg px-[0.35em] py-[0.1em] font-mono text-[0.86em]">{shown}</code>;
    else if (type === "link") shown = <BotLink href={String(attrs?.href)}>{shown}</BotLink>;
  }
  return shown;
}

/** Checked here too, where it is opened: what reads the Markdown also reads it for 노트, which may come to allow more. */
const SAFE_ADDRESS = /^(https?:\/\/|mailto:)/i;

function BotLink({ href, children }: { href: string; children: ReactNode }): ReactNode {
  const platform = usePlatform();
  if (!SAFE_ADDRESS.test(href)) return children;
  return (
    <a
      href={href}
      title={href}
      rel="noopener noreferrer nofollow"
      onClick={(e) => {
        e.preventDefault();
        void platform.openExternal(href).catch(() => {});
      }}
      className={`rounded-sm break-all text-accent-fg underline ${FOCUS_RING}`}
    >
      {children}
    </a>
  );
}
