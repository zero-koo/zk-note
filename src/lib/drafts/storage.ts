/** Where edits live on this device, per 사용자 (ADR-0015). Values are opaque text. */
export interface DraftStorage {
  list: (userId: string) => Promise<[key: string, value: string][]>;
  put: (userId: string, key: string, value: string) => Promise<void>;
  /** Not there where a `put` outlives the page that asked for it. */
  haste?: DraftHaste;
  remove: (userId: string, key: string) => Promise<void>;
  files: DraftFiles;
}

/**
 * For a page about to close. `list` has what is kept this way too, and a later
 * `put` or `remove` takes its place.
 */
export interface DraftHaste {
  /** Keeps `value` before it returns. Throws where there is no room. */
  put: (userId: string, key: string, value: string) => void;
  /** Moves the draft `key` to where `put` of the storage keeps them, if it is not there. */
  settle: (userId: string, key: string) => Promise<void>;
}

/** The files not uploaded yet, kept as safe as the edits are, by the local id of the 첨부. */
export interface DraftFiles {
  ids: (userId: string) => Promise<string[]>;
  put: (userId: string, id: string, file: Blob) => Promise<void>;
  /** The bytes, whose type may be lost. */
  read: (userId: string, id: string) => Promise<Blob | undefined>;
  remove: (userId: string, id: string) => Promise<void>;
}

/** Edits kept in memory only, for tests. */
export function memoryDraftStorage(): DraftStorage & { rows: Map<string, string>; blobs: Map<string, Blob> } {
  const rows = new Map<string, string>();
  const blobs = new Map<string, Blob>();
  const idOf = (userId: string, key: string) => JSON.stringify([userId, key]);
  const listed = <T>(of: Map<string, T>, userId: string) =>
    [...of].flatMap(([id, value]) => {
      const [owner, key] = JSON.parse(id) as [string, string];
      return owner === userId ? [[key, value] as [string, T]] : [];
    });
  return {
    rows,
    blobs,
    list: async (userId) => listed(rows, userId),
    put: async (userId, key, value) => void rows.set(idOf(userId, key), value),
    remove: async (userId, key) => void rows.delete(idOf(userId, key)),
    files: {
      ids: async (userId) => listed(blobs, userId).map(([id]) => id),
      put: async (userId, id, file) => void blobs.set(idOf(userId, id), file),
      read: async (userId, id) => blobs.get(idOf(userId, id)),
      remove: async (userId, id) => void blobs.delete(idOf(userId, id)),
    },
  };
}

const refuse = () => Promise.reject(new Error("임시 저장소가 열리지 않았습니다"));

/** Stands in for storage that cannot be opened: it holds nothing and keeps nothing. */
export const refusingDraftStorage: DraftStorage = {
  list: async () => [],
  put: refuse,
  remove: () => Promise.resolve(),
  files: { ids: async () => [], put: refuse, read: async () => undefined, remove: () => Promise.resolve() },
};
