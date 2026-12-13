/**
 * The 사용자's calendar date as `YYYY-MM-DD`, in their own time zone. A
 * 데일리 노트 belongs to the day the 사용자 is living, not the UTC day, so this
 * is computed on the client and handed to the backend.
 */
export function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
