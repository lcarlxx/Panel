import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    // Playwright owns tests/e2e; Vitest must not try to run those specs.
    exclude: [...configDefaults.exclude, "tests/e2e/**"],
  },
});
