/**
 * Mock for `@tauri-apps/api/core`, swapped in by Vite when `PANEL_E2E=1`.
 *
 * Defining `__TAURI_INTERNALS__` makes `isTauriRuntime()` return true so the app runs
 * its real desktop code paths instead of its browser-preview fallbacks.
 */
import { handleCommand, installE2EHooks } from "./mockBackend";

if (typeof window !== "undefined") {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
    __panelE2e: true,
  };
  installE2EHooks();
}

export async function invoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  return (await handleCommand(command, args ?? {})) as T;
}
