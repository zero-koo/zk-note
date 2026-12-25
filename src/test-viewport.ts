import { act } from "@testing-library/react";

/** Set the test window's width, which `matchMedia` then answers from. */
export function setViewportWidth(width: number): void {
  const { happyDOM } = globalThis.window as unknown as { happyDOM: { setViewport: (viewport: { width: number }) => void } };
  act(() => happyDOM.setViewport({ width }));
}
