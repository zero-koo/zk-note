/**
 * An image 첨부, from this device if it was seen here before, and kept here
 * otherwise (ADR-0026). One that cannot be kept, being too large or not to be
 * read from here, is shown from its URL.
 *
 * Its place is as large as it will be before it comes, so that nothing below
 * it moves (zk-note#55). One uploaded without its size has none until some
 * browser has drawn it, which tells the server.
 */

import { useMutation } from "convex/react";
import { type ReactElement, type ReactNode, useEffect, useRef, useState } from "react";
import { NO_URL, type RemoteFile, useAttachmentFiles } from "~/lib/attachment-files.ts";
import { useConnection } from "~/lib/connection.tsx";
import { isLocalId } from "~/lib/drafts/names.ts";
import { sizeOf } from "~/lib/image-size.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import type { ImageSize } from "../../../convex/imageSize.ts";
import { Spinner } from "../layout/loading.tsx";

type Image =
  | { from: "nowhere yet" }
  | { from: "device"; blob: Blob }
  | { from: "url"; hasFailed: boolean }
  /** Not on this device, and the server is out of reach. */
  | { from: "nowhere" };

/**
 * @param unavailable  What to show while the image cannot be had for want of the server.
 */
export function AttachmentImage({
  file: { _id, url, size, imageSize },
  alt,
  unavailable,
}: {
  file: RemoteFile;
  alt: string;
  unavailable: ReactNode;
}): ReactElement {
  const files = useAttachmentFiles();
  const { isOffline } = useConnection();
  const [image, setImage] = useState<Image>({ from: "nowhere yet" });
  const isShown = image.from === "device" || (image.from === "url" && !image.hasFailed);

  // Runs again as the connection goes and comes back, for an image not shown by then.
  // biome-ignore lint/correctness/useExhaustiveDependencies(isShown): A URL that fails while connected is not tried over and over.
  useEffect(() => {
    if (isShown) {
      return;
    }
    let isStale = false;
    if (!isOffline) {
      setImage({ from: "nowhere yet" });
    }
    void (isOffline ? files.read(_id) : files.fetch({ _id, url, size })).then((blob) => {
      if (isStale) {
        return;
      }
      if (blob) {
        setImage({ from: "device", blob });
      } else {
        setImage(isOffline || url === NO_URL ? { from: "nowhere" } : { from: "url", hasFailed: false });
      }
    });
    return () => {
      isStale = true;
    };
  }, [files, _id, url, size, isOffline]);

  const local = useLocalUrl(image.from === "device" ? image.blob : null);
  const src = image.from === "url" ? url : local;
  const recordSize = useRecordSize(_id, imageSize);
  if (image.from === "nowhere") {
    const isWide = imageSize !== undefined && imageSize.width >= CARD_WIDTH;
    return <Place size={isWide ? imageSize : undefined}>{unavailable}</Place>;
  }
  if (src === null) {
    const spinner = <Spinner size={20} />;
    return <Place size={imageSize}>{imageSize ? spinner : <div className="attachment-card">{spinner}</div>}</Place>;
  }

  const onError = () => {
    if (image.from === "url") {
      setImage({ from: "url", hasFailed: true });
    }
    if (image.from !== "device") {
      return;
    }
    // Kept in name only: its content is gone from the disk. Otherwise it is no image this browser draws.
    image.blob
      .slice(0, 1)
      .arrayBuffer()
      .catch(() => {
        files.remove(_id);
        setImage({ from: "url", hasFailed: false });
      });
  };
  return (
    <Place size={imageSize}>
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: it hears of itself being loaded, not of the 사용자. */}
      <img src={src} alt={alt} draggable={false} onError={onError} onLoad={(e) => recordSize(sizeOf(e.currentTarget))} />
    </Place>
  );
}

/** As wide as a card is at least (`.attachment-card`). Offline, one stands in for a narrower image as it is. */
const CARD_WIDTH = 280;

/** Where the image goes, as large as it is drawn. Of no known `size`, as large as what is in it. */
function Place({ size, children }: { size: ImageSize | undefined; children: ReactNode }): ReactElement {
  if (!size) {
    return <div>{children}</div>;
  }
  return (
    <div className="attachment-place" style={{ width: size.width, aspectRatio: `${size.width} / ${size.height}` }}>
      {children}
    </div>
  );
}

/**
 * Takes the size the image was drawn at, and tells the server if it has none.
 * Only while the server is there: Convex would hold it otherwise, and what
 * this device keeps with it.
 */
function useRecordSize(id: string, known: ImageSize | undefined): (drawn: ImageSize | undefined) => void {
  const record = useMutation(api.attachments.recordImageSize);
  const { isReachable } = useConnection();
  const [drawn, setDrawn] = useState<ImageSize>();
  const isTold = useRef(false);
  useEffect(() => {
    if (known || !drawn || !isReachable || isLocalId(id) || isTold.current) {
      return;
    }
    isTold.current = true;
    record({ attachmentId: id as Id<"attachments">, imageSize: drawn }).catch((error: unknown) =>
      console.error("이미지의 크기를 남기지 못했습니다:", error),
    );
  }, [record, id, known, drawn, isReachable]);
  return setDrawn;
}

/** What a page of its own cannot run script from. An SVG can. */
const PICTURE = /^image\/(?:png|jpeg|gif|webp|avif|bmp|heic|heif)$/u;

/**
 * A URL for `blob` while it is on screen. A `blob:` one is of the app's
 * origin, and the browser can open an image in a tab: there an SVG would run
 * as the app and read its tokens. A `data:` page has no origin.
 */
function useLocalUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (blob === null) {
      return;
    }
    if (PICTURE.test(blob.type)) {
      const made = URL.createObjectURL(blob);
      setUrl(made);
      return () => URL.revokeObjectURL(made);
    }
    const reader = new FileReader();
    reader.onload = () => setUrl(reader.result as string);
    reader.onerror = () => setUrl("data:,");
    reader.readAsDataURL(blob);
    return () => reader.abort();
  }, [blob]);
  return url;
}
