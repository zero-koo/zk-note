/** What this device keeps the answer to a query under. */

import { type FunctionReference, getFunctionName } from "convex/server";
import { convexToJson, type Value } from "convex/values";

type Query = FunctionReference<"query">;

export function cacheKey(query: Query, args: Query["_args"]): string {
  return JSON.stringify([getFunctionName(query), convexToJson(args)]);
}

/** How the keys of all answers to `query` start. */
export const cacheKeyStart = (query: Query): string => `${JSON.stringify([getFunctionName(query)]).slice(0, -1)},`;

/** The name and the arguments of the query that `key` is of. */
export function askedBy(key: string): { queryName: string; args: Record<string, Value> } {
  const [queryName, args] = JSON.parse(key);
  return { queryName, args };
}
