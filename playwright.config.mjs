import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./test/browser",
  testMatch: ["*.spec.mjs"],
  timeout: 120_000,
  use: { browserName: "chromium", headless: true },
  workers: 1,
});
