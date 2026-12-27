/** Puts what was shared from other apps (ADR-0056) into the field of 적기, and opens it. Nothing is saved until the 사용자 says so. */

import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { addedOnce, takeShared } from "~/lib/shared.ts";
import { copyTexts } from "~/lib/text-backup.ts";
import { isTextKept, readText, unsentKey, writeText } from "~/lib/unsent-text.ts";
import { useDrafts } from "./drafts-context.ts";

export function TakeShared(): null {
  const { userId } = useDrafts();
  const { isConfirmed, isOffline } = useConnection();
  const navigate = useNavigate();
  // Of a session the server is about to refuse, the 사용자 would log in again and not find it.
  const mayTake = isConfirmed || isOffline;
  useEffect(() => {
    if (!mayTake) {
      return;
    }
    const key = unsentKey(userId, "capture");
    const taking = takeShared(async (shared) => {
      const text = addedOnce(readText(key), shared);
      writeText(key, text);
      if (!isTextKept(key, text)) {
        return false;
      }
      try {
        await copyTexts();
        return true;
      } catch (error) {
        console.error("공유한 글의 사본을 이 기기에 남기지 못했습니다:", error);
        return false;
      }
    });
    void taking
      .then((wasAny) => {
        if (wasAny) {
          void navigate({ to: "/write" });
        }
      })
      .catch((error: unknown) => console.error("공유한 글을 가져오지 못했습니다:", error));
  }, [mayTake, userId, navigate]);
  return null;
}
