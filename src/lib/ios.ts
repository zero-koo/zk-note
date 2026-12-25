const IOS = /iPhone|iPad|iPod/u;
const MAC = /Macintosh/u;

/** An iPhone or an iPad, in any of its browsers. */
export function isIos(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac.
  return IOS.test(userAgent) || (MAC.test(userAgent) && maxTouchPoints > 1);
}
