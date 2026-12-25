/** The commands and events of the app itself, which need no capability. */

export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(command, args);
}

export function on(event: string, listener: () => void): () => void {
  const stopped = new AbortController();
  void (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    const unlisten = await listen(event, () => !stopped.signal.aborted && listener());
    if (stopped.signal.aborted) {
      unlisten();
    } else {
      stopped.signal.addEventListener("abort", unlisten);
    }
  })().catch((error: unknown) => console.error(`${event} 를 들을 수 없습니다:`, error));
  return () => stopped.abort();
}
