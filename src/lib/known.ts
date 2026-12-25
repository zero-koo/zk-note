/** `value`, which the code around has made sure of. Being wrong about that throws here, saying `what` is missing. */
export function known<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`${what} is missing`);
  }
  return value;
}
