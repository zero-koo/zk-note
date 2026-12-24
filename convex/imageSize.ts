// convex/imageSize.ts
//
// How large an image 첨부 is, as it is drawn: a photo stored on its side is
// measured upright (zk-note#55). The client measures it, so the server takes
// it for a claim: one out of bounds is dropped, never a reason to refuse the
// file. A wrong one only gives the image a wrong place.

import { v, type Infer } from "convex/values";

export const imageSizeValidator = v.object({ width: v.number(), height: v.number() });
export type ImageSize = Infer<typeof imageSizeValidator>;

/** The longest side a JPEG can have. */
const MAX_SIDE = 65_535;
const isSide = (side: number) => Number.isInteger(side) && side >= 1 && side <= MAX_SIDE;

/** `size` if an image can be that large. */
export const plausibleSize = (size: ImageSize | undefined): ImageSize | undefined =>
  size && isSide(size.width) && isSide(size.height) ? size : undefined;
