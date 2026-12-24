/** Whether shortcuts here are pressed with ⌘, not Ctrl. */
export const IS_APPLE = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
