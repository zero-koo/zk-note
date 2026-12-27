/** Puts what was shared from other apps (ADR-0056) into the field of 적기, and opens it. Nothing is saved until the 사용자 says so. */

import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { addedTo, takeShared } from "~/lib/shared.ts";
import { isTextKept, readText, unsentKey, writeText } from "~/lib/unsent-text.ts";
import { useDrafts } from "./drafts-context.ts";

export function TakeShared(): null {
  const { userId } = useDrafts();
  const navigate = useNavigate();
  useEffect(() => {
    const key = unsentKey(userId, "capture");
    const taking = takeShared((shared) => {
      const text = addedTo(readText(key), shared);
      writeText(key, text);
      return isTextKept(key, text);
    });
    void taking
      .then((wasAny) => {
        if (wasAny) {
          void navigate({ to: "/write" });
        }
      })
      .catch((error: unknown) => console.error("공유한 글을 가져오지 못했습니다:", error));
  }, [userId, navigate]);
  return null;
}
