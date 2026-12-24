/** An iPhone or an iPad, in any of its browsers. */
export function isIos(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac.
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);
}
