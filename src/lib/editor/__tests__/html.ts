/**
 * Test documents written as the HTML the 노트 extensions read, for the
 * parts plain HTML spells at length: 태스크 checkboxes and 노트 links.
 */

/** A 태스크 checkbox: its line, then the blocks under it. */
export function task(
  title: string,
  { id, done = false }: { id?: string; done?: boolean } = {},
  ...under: string[]
): string {
  const idAttr = id ? ` data-task-id="${id}"` : "";
  return `<li data-type="taskItem" data-checked="${done}"${idAttr}><p>${title}</p>${under.join("")}</li>`;
}

export function tasks(...items: string[]): string {
  return `<ul data-type="taskList">${items.join("")}</ul>`;
}

/** A 노트 link, tied to `noteId` or, without one, written by hand. */
export function link(name: string, noteId?: string): string {
  const idAttr = noteId ? ` data-note-id="${noteId}"` : "";
  return `<span data-wiki-link data-target="${name}"${idAttr}>[[${name}]]</span>`;
}

export const IMAGE = '<p><img src="https://example.convex.cloud/storage/abc" alt="스크린샷"></p>';

export const TABLE =
  "<table><tr><th><p>항목</p></th><th><p>값</p></th></tr><tr><td><p>가</p></td><td><p>1</p></td></tr></table>";
