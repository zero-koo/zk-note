/**
 * A stand-in for what `useMutation` answers: `fn` itself, also taking an
 * optimistic update and ignoring it, since no Convex client runs in a test.
 */
export function mutationOf<F extends object>(fn: F): F {
  return Object.assign(fn, { withOptimisticUpdate: () => fn });
}
