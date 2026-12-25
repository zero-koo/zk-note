/** How large an image is, for its place to be kept before it comes (zk-note#55). */

import { type ImageSize, plausibleSize } from "../../convex/imageSize.ts";

/** Its pixels are not drawn, so it takes milliseconds. A file that takes longer goes in unmeasured, and is measured when it is shown. */
const MEASURE_MS = 2000;

/** The size `img` has upright. An SVG with none has what the browser gives it. */
export const sizeOf = (img: HTMLImageElement): ImageSize | undefined =>
  plausibleSize({ width: img.naturalWidth, height: img.naturalHeight });

/** The size of the image in `file`, or undefined for what this browser cannot draw. */
export async function measureImage(file: Blob): Promise<ImageSize | undefined> {
  if (!file.type.startsWith("image/")) {
    return undefined;
  }
  let made: string | undefined;
  try {
    const url = URL.createObjectURL(file);
    made = url;
    const img = new Image();
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
      setTimeout(reject, MEASURE_MS);
      img.src = url;
    });
    return sizeOf(img);
  } catch {
    return undefined;
  } finally {
    if (made !== undefined) {
      URL.revokeObjectURL(made);
    }
  }
}
