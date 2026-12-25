/** The shortcut for every app: how a press is written, shown and refused (ADR-0045). */
import { describe, expect, it } from "vitest";
import { doneInApp, globalKeysLabel, isPlainCommand, pressedKeys } from "../global-shortcut.ts";

const press = (code: string, ...held: string[]) => ({
  code,
  ctrlKey: held.includes("ctrl"),
  altKey: held.includes("alt"),
  shiftKey: held.includes("shift"),
  metaKey: held.includes("meta"),
});

it("is written by the place of the key, and waits for one", () => {
  expect(pressedKeys(press("KeyN", "alt", "ctrl"))).toBe("Ctrl-Alt-KeyN");
  expect(pressedKeys(press("Digit1", "meta", "shift", "ctrl"))).toBe("Ctrl-Shift-Meta-Digit1");
  expect(pressedKeys(press("AltLeft", "alt"))).toBeNull();
  expect(pressedKeys(press("ControlRight", "ctrl", "alt"))).toBeNull();
});

it("is shown as a Mac shows it", () => {
  expect(globalKeysLabel("Ctrl-Alt-KeyN")).toBe("⌃⌥N");
  expect(globalKeysLabel("Ctrl-Shift-Meta-Digit1")).toBe("⌃⇧⌘1");
  expect(globalKeysLabel("Alt-Space")).toBe("⌥Space");
  expect(globalKeysLabel("Alt-Minus")).toBe("⌥-");
  expect(globalKeysLabel("F5")).toBe("F5");
});

describe("what it would take away", () => {
  it.each([
    ["Meta-KeyC", true],
    ["Shift-Meta-KeyC", true],
    ["Ctrl-Meta-KeyC", false],
    ["Alt-Meta-KeyC", false],
    ["Alt-Space", false],
  ])("%s is one of ⌘ alone: %s", (keys, isPlain) => {
    expect(isPlainCommand(keys)).toBe(isPlain);
  });

  it("is said by what this app does with it", () => {
    expect(doneInApp("Meta-KeyK")).toBe("검색");
    expect(doneInApp("Ctrl-KeyT")).toBe("태스크");
    expect(doneInApp("Alt-Meta-Digit1")).toBe("제목 1");
    expect(doneInApp("Meta-Slash")).toBe("블록 메뉴");
    expect(doneInApp("Ctrl-Alt-KeyN")).toBeNull();
  });
});
