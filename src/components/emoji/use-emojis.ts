import { useEffect, useState } from "react";
import { type EmojiKind, loadEmojis } from "~/lib/emoji/emoji.ts";

/** The emoji, read once they are first `wanted`. Neither there nor loading, they could not be read. */
export function useEmojis(wanted: boolean): { kinds: EmojiKind[] | null; isLoading: boolean } {
  const [kinds, setKinds] = useState<EmojiKind[] | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  useEffect(() => {
    if (!wanted || kinds) {
      return;
    }
    setHasFailed(false);
    loadEmojis().then(setKinds, (error: unknown) => {
      console.warn("이모지를 불러오지 못했습니다:", error);
      setHasFailed(true);
    });
  }, [wanted, kinds]);
  return { kinds, isLoading: kinds === null && !hasFailed };
}
