/**
 * An image 첨부, from this device if it was seen here before, and kept here
 * otherwise (ADR-0026). One that cannot be kept, being too large or not to be
 * read from here, is shown from its URL.
 */
import { useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useAttachmentFiles, type RemoteFile } from "~/lib/attachment-files";
import { useConnection } from "~/lib/connection";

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
  const [blob, setBlob] = useState<Blob | null>(null);
  // Whether the URL stands in for the file, and whether that failed too.
  const [remote, setRemote] = useState<"loading" | "failed" | null>(files === null ? "loading" : null);

  // Again once back online, for what could not be had without the server.
  useEffect(() => {
    if (files === null || blob !== null) return;
    let isGone = false;
    void files.fetch({ _id, url, size }).then((got) => {
      if (isGone) return;
      if (got) setBlob(got);
      else setRemote((was) => (isOffline ? (was ?? "failed") : "loading"));
    });
    return () => {
      isGone = true;
    };
  }, [files, blob, _id, url, size, isOffline]);

  const kept = useObjectUrl(blob);
  const src = kept ?? (blob === null && remote !== null ? url : null);
  if (src === null) return <div className="attachment-card text-subtle">첨부 불러오는 중…</div>;
  if (blob === null && remote === "failed" && isOffline) return <>{unavailable}</>;
  return <img src={src} alt={alt} draggable={false} onError={() => blob === null && setRemote("failed")} />;
}

/** A URL for `blob` while it is on screen. */
function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (blob === null) return;
    const made = URL.createObjectURL(blob);
    setUrl(made);
    return () => {
      URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [blob]);
  return url;
}
