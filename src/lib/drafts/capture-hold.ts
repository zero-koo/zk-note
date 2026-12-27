/**
 * Keeps what was written in 빠른 캡처 or 적기 where it is while the 사용자 is asked about it at logout (ADR-0045). Put in
 * meanwhile, it would be an edit, and be discarded with those without having been shown.
 */
export interface CaptureHold {
  isHeld: () => boolean;
  hold: () => void;
  release: () => void;
  onRelease: (listener: () => void) => () => void;
}

export function createCaptureHold(): CaptureHold {
  let isHeld = false;
  const listeners = new Set<() => void>();
  return {
    isHeld: () => isHeld,
    hold() {
      isHeld = true;
    },
    release() {
      isHeld = false;
      for (const listener of listeners) {
        listener();
      }
    },
    onRelease(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
