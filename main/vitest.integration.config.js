import { defineConfig } from "vitest/config";
import path from "path";

export default defineConfig({

  test: {
    name: "integration",
    environment: "node",

    include: ["tests/integration/**/*.test.js"],

    setupFiles: ["./tests/setup/integration.setup.js"],
    alias: {
      "@": path.resolve(process.cwd(), "src"),
    },
    testTimeout: 30000,
    hookTimeout: 30000,

    // Avoid concurrent DB modifications initially.
    fileParallelism: false,
    singleThread: true,
  },
});