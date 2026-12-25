const ANDROID = /Android/u;
const LINUX = /Linux/u;

/** An Android phone or tablet. A Linux computer with a touchscreen passes for one. */
export function isAndroid(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // On a tablet or an unfolded phone Chrome asks for desktop pages, and says it is a Linux computer.
  return ANDROID.test(userAgent) || (LINUX.test(userAgent) && maxTouchPoints > 1);
}
