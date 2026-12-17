/**
 * Mock for `@tauri-apps/plugin-dialog`, swapped in by Vite when `PANEL_E2E=1`.
 * Returns deterministic paths instead of opening native pickers.
 */
const PICKED_FOLDER = "C:\\Comics\\New Imports";

export async function open(options?: { directory?: boolean }): Promise<string> {
  return options?.directory ? PICKED_FOLDER : "C:\\Comics\\Synthetic Hero 3.cbz";
}

export async function save(options?: { defaultPath?: string }): Promise<string> {
  return options?.defaultPath ?? "C:\\Comics\\saved-page.png";
}
