export function isAndroid(): boolean {
  const { userAgent, maxTouchPoints } = navigator;
  // On a tablet or an unfolded phone Chrome asks for desktop pages, and says it is a Linux computer.
  return /Android/.test(userAgent) || (/Linux/.test(userAgent) && maxTouchPoints > 1);
}
