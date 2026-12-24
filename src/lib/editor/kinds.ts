/** The kinds of blocks one can be turned into (blocks.ts), apart from the editor, which the app loads later. */

export const BLOCK_KINDS = [
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "bulletList",
  "orderedList",
  "plainCheckbox",
  "task",
  "blockquote",
  "codeBlock",
] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

/** What the menus and the list of shortcuts call them. */
export const KIND_NAME: Record<BlockKind, string> = {
  paragraph: "본문",
  heading1: "제목 1",
  heading2: "제목 2",
  heading3: "제목 3",
  bulletList: "글머리 목록",
  orderedList: "번호 목록",
  plainCheckbox: "체크박스",
  task: "태스크",
  blockquote: "인용",
  codeBlock: "코드블록",
};
