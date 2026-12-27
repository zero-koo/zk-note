/** IndexedDB databases (ADR-0026), most of them keyed by whose each row is. */

// biome-ignore lint/suspicious/noConfusingVoidType: most only write, and return nothing.
type Act<T> = (tx: IDBTransaction) => IDBRequest<T> | void;

/** Every key of `owner`, in a store whose key is `[owner, …]`: an array sorts after every string. */
export const keysOf = (owner: string): IDBKeyRange => IDBKeyRange.bound([owner], [owner, []]);

/** Delete from `store` what is not `owner`'s. */
export function dropOthers(store: IDBObjectStore, owner: string): void {
  store.delete(IDBKeyRange.upperBound([owner]));
  store.delete(IDBKeyRange.lowerBound([owner, []]));
}

/**
 * Returns what runs `act` in one transaction over all `stores` (name → key
 * path), in call order. It answers what the request `act` returns found, once
 * everything is written, and rejects with nothing written.
 */
export function deviceDatabase(
  name: string,
  stores: Record<string, string[]>,
): <T>(act: Act<T>, mode?: IDBTransactionMode) => Promise<T | undefined> {
  let opening: Promise<IDBDatabase> | undefined;
  const database = () => {
    opening ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        for (const [store, keyPath] of Object.entries(stores)) {
          request.result.createObjectStore(store, { keyPath });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      // Tried again the next time.
      opening = undefined;
      throw error;
    });
    return opening;
  };

  return async <T>(act: Act<T>, mode: IDBTransactionMode = "readwrite") => {
    const db = await database();
    return new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(Object.keys(stores), mode);
      const request = act(tx);
      tx.oncomplete = () => resolve(request?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  };
}
