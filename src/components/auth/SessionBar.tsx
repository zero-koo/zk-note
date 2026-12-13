/**
 * Who is signed in, and the way out.
 *
 * Mounted inside `<AuthGate>`, so its `currentUser` subscription only ever
 * opens for a signed-in 사용자 — the same rule the rest of the app follows.
 *
 * It sits at the top of the content column of `<AppShell>` (issue #7), beside
 * the 폴더 트리 사이드바 rather than inside it — the sidebar is about 노트, and
 * this is about who is signed in.
 */

import type { ReactElement } from "react";
import { useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "../../../convex/_generated/api";

export function SessionBar(): ReactElement {
  const currentUser = useQuery(api.auth.currentUser);
  const { signOut } = useAuthActions();

  return (
    <div
      data-testid="session-bar"
      className="flex items-center justify-end gap-3 border-b px-4 py-2 text-sm"
    >
      <span className="text-muted">
        {currentUser?.name ?? currentUser?.email ?? ""}
      </span>
      <button
        type="button"
        onClick={() => void signOut()}
        className="rounded border px-2 py-1"
      >
        로그아웃
      </button>
    </div>
  );
}
