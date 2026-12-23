/**
 * Mock for `@tauri-apps/api/window`, swapped in by Vite when `PANEL_E2E=1`.
 * Only the surface Panel actually touches is implemented.
 */
export type UnlistenFn = () => void;

export interface MockAppWindow {
  label: string;
  setFullscreen(fullscreen: boolean): Promise<void>;
  isFullscreen(): Promise<boolean>;
  isMaximized(): Promise<boolean>;
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  close(): Promise<void>;
  setFocus(): Promise<void>;
  onResized(handler: () => void): Promise<UnlistenFn>;
  onDragDropEvent(
    handler: (event: { payload: { type: string; paths: string[] } }) => void,
  ): Promise<UnlistenFn>;
}

const appWindow: MockAppWindow = {
  label: "main",
  async setFullscreen() {
    /* no-op in the browser */
  },
  async isFullscreen() {
    return false;
  },
  async isMaximized() {
    return false;
  },
  async minimize() {
    /* no-op in the browser */
  },
  async toggleMaximize() {
    /* no-op in the browser */
  },
  async close() {
    /* no-op in the browser */
  },
  async setFocus() {
    /* no-op in the browser */
  },
  async onResized() {
    return () => {
      /* no-op in the browser */
    };
  },
  async onDragDropEvent() {
    return () => {
      /* no-op in the browser */
    };
  },
};

export function getCurrentWindow(): MockAppWindow {
  return appWindow;
}
