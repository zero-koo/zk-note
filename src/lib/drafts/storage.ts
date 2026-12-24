/** Where edits live on this device, per 사용자 (ADR-0015). Values are opaque text. */
export interface DraftStorage {
  list(userId: string): Promise<Array<[key: string, value: string]>>;
  put(userId: string, key: string, value: string): Promise<void>;
  remove(userId: string, key: string): Promise<void>;
}

/** Edits kept in memory only, for tests. */
export function memoryDraftStorage(): DraftStorage & { rows: Map<string, string> } {
  const rows = new Map<string, string>();
  return {
    rows,
    list: async (userId) =>
      [...rows].flatMap(([id, value]) => {
        const [owner, key] = JSON.parse(id) as [string, string];
        return owner === userId ? [[key, value] as [string, string]] : [];
      }),
    put: async (userId, key, value) => void rows.set(JSON.stringify([userId, key]), value),
    remove: async (userId, key) => void rows.delete(JSON.stringify([userId, key])),
  };
}

/** Stands in for storage that cannot be opened: it holds nothing and keeps nothing. */
export const refusingDraftStorage: DraftStorage = {
  list: async () => [],
  put: () => Promise.reject(new Error("임시 저장소가 열리지 않았습니다")),
  remove: async () => {},
};
