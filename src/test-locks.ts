import { noop } from "~/lib/noop.ts";

/** What `navigator.locks` does, as far as the app uses it. happy-dom has none. */
export function memoryLocks() {
  const queues = new Map<string, Promise<unknown>>();
  return {
    async request(name: string, ...rest: unknown[]) {
      const run = rest.at(-1) as (lock: object | null) => unknown;
      const { ifAvailable, signal } = (rest.length > 1 ? rest[0] : {}) as { ifAvailable?: boolean; signal?: AbortSignal };
      const held = queues.get(name);
      if (held && ifAvailable) {
        return await run(null);
      }
      const turn = (held ?? Promise.resolve()).then(() => (signal?.aborted ? undefined : run({ name })));
      const over: Promise<unknown> = turn.catch(noop).then(() => queues.get(name) === over && queues.delete(name));
      queues.set(name, over);
      return await turn;
    },
    query: async () => ({ held: [...queues.keys()].map((name) => ({ name })) }),
  };
}
