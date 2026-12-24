import { expect, it } from "vitest";
import { overlayTitles } from "../shown-titles";

const overlay = overlayTitles(new Map([["n1", "새 제목"]]));

it("names a 노트 as the 사용자 last did, wherever its title is shown", () => {
  const notes = [{ _id: "n1", title: "옛 제목" }, { _id: "n2", title: "다른 노트" }];
  const shown = [{ _id: "n1", title: "새 제목" }, { _id: "n2", title: "다른 노트" }];
  expect(overlay("tree:get", { folders: [], notes } as never)).toEqual({ folders: [], notes: shown });
  expect(overlay("search:palette", { tasks: [], notes } as never)).toEqual({ tasks: [], notes: shown });
  expect(overlay("notes:searchTitles", notes as never)).toEqual(shown);
  expect(overlay("notes:trashed", notes as never)).toEqual(shown);
  expect(overlay("notes:linkTargets", [{ noteId: "n1", title: "옛 제목" }] as never)).toEqual([
    { noteId: "n1", title: "새 제목" },
  ]);
  expect(overlay("notes:backlinks", { links: [{ noteId: "n1", title: "옛 제목" }] } as never)).toEqual({
    links: [{ noteId: "n1", title: "새 제목" }],
  });
});

it("leaves a deleted 노트 deleted, and the server's own word on a title alone", () => {
  const gone = [{ noteId: "n1", title: null }];
  expect(overlay("notes:linkTargets", gone as never)).toEqual(gone);
  const note = { _id: "n1", title: "옛 제목" };
  expect(overlay("notes:get", note as never)).toBe(note);
});
