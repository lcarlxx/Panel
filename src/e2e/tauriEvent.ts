/**
 * Mock for `@tauri-apps/api/event`, swapped in by Vite when `PANEL_E2E=1`.
 *
 * Listeners are stored so a test can push backend events (thumbnail ready, library
 * updated, open-paths) through `emitE2EEvent` if it needs to.
 */
export type UnlistenFn = () => void;

type Handler = (event: { event: string; payload: unknown }) => void;

const registry = new Map<string, Set<Handler>>();

export async function listen<T>(
  event: string,
  handler: (event: { event: string; payload: T }) => void,
): Promise<UnlistenFn> {
  const set = registry.get(event) ?? new Set<Handler>();
  set.add(handler as Handler);
  registry.set(event, set);
  return () => {
    set.delete(handler as Handler);
  };
}

export function emitE2EEvent(event: string, payload: unknown): void {
  registry.get(event)?.forEach((handler) => handler({ event, payload }));
}
