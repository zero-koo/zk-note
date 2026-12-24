/**
 * An image 첨부, from this device if it was seen here before, and kept here
 * otherwise (ADR-0026). One that cannot be kept, being too large or not to be
 * read from here, is shown from its URL.
 */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { NO_URL, useAttachmentFiles, type RemoteFile } from "~/lib/attachment-files";
import { useConnection } from "~/lib/connection";
import { Spinner } from "../layout/loading";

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
  file: { _id, url, size },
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
    if (isShown) return;
    let isStale = false;
    if (!isOffline) setImage({ from: "nowhere yet" });
    void (isOffline ? files.read(_id) : files.fetch({ _id, url, size })).then((blob) => {
      if (isStale) return;
      if (blob) setImage({ from: "device", blob });
      else setImage(isOffline || url === NO_URL ? { from: "nowhere" } : { from: "url", hasFailed: false });
    });
    return () => {
      isStale = true;
    };
  }, [files, _id, url, size, isOffline]);

  const local = useLocalUrl(image.from === "device" ? image.blob : null);
  const src = image.from === "url" ? url : local;
  if (image.from === "nowhere") return <>{unavailable}</>;
  if (src === null) {
    return (
      <div className="attachment-card">
        <Spinner size={20} />
      </div>
    );
  }

  const onError = () => {
    if (image.from === "url") setImage({ from: "url", hasFailed: true });
    if (image.from !== "device") return;
    // Kept in name only: its content is gone from the disk. Otherwise it is no image this browser draws.
    image.blob
      .slice(0, 1)
      .arrayBuffer()
      .catch(() => {
        files.remove(_id);
        setImage({ from: "url", hasFailed: false });
      });
  };
  return <img src={src} alt={alt} draggable={false} onError={onError} />;
}

/** What a page of its own cannot run script from. An SVG can. */
const PICTURE = /^image\/(png|jpeg|gif|webp|avif|bmp|heic|heif)$/;

/**
 * A URL for `blob` while it is on screen. A `blob:` one is of the app's
 * origin, and the browser can open an image in a tab: there an SVG would run
 * as the app and read its tokens. A `data:` page has no origin.
 */
function useLocalUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (blob === null) return;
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
