// Starts the Vite dev server with the E2E IPC mocks enabled.
//
// Cross-platform replacement for `PANEL_E2E=1 vite`: the flag is set in-process before
// Vite loads vite.config.ts, so the @tauri-apps/* aliases point at src/e2e.
import { createServer } from "vite";

process.env.PANEL_E2E = "1";

const server = await createServer();
await server.listen();
server.printUrls();

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
