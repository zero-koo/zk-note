/**
 * Where this device keeps which 묶음 of 프로젝트 are folded. The keys bear their
 * names, so they go when a session ends in any way.
 */
import { keysUnder } from "./kept-at-once.ts";

const SIDEBAR = "zk-note.shell.projects.";
const LIST = "zk-note.projects.";

export const sidebarGroupKey = (path: string): string => SIDEBAR + path;
export const listGroupKey = (path: string): string => LIST + path;

export function forgetGroupsOpen(): void {
  for (const key of [...keysUnder(SIDEBAR), ...keysUnder(LIST)]) {
    localStorage.removeItem(key);
  }
}
