/**
 * What an iPad shows while the installed app starts. `pnpm icons` draws them. iOS wants the exact size of the screen,
 * and shows a blank one where there is none: these are the 11-inch iPads.
 */
const SCREENS = [
  [834, 1194],
  [834, 1210],
];
/** `--color-canvas` (globals.css). */
export const CANVAS = { light: "#FFFFFF", dark: "#17181C" };

export const STARTUP_IMAGES = SCREENS.flatMap(([width, height]) =>
  (["portrait", "landscape"] as const).flatMap((orientation) =>
    (["light", "dark"] as const).map((scheme) => ({
      href: `/startup/${width}x${height}-${orientation}-${scheme}.png`,
      media: `(device-width: ${width}px) and (device-height: ${height}px) and (-webkit-device-pixel-ratio: 2) and (orientation: ${orientation}) and (prefers-color-scheme: ${scheme})`,
      /** In the screen's own pixels. */
      width: 2 * (orientation === "portrait" ? width : height),
      height: 2 * (orientation === "portrait" ? height : width),
      canvas: CANVAS[scheme],
    })),
  ),
);
