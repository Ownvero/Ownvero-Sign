import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: /.*\.spec\.ts/,
  timeout: 90000,
  workers: 1,
  use: {
    actionTimeout: 12000,
    baseURL: process.env.APP_URL || "http://127.0.0.1:4317",
    channel: "chrome",
    viewport: { width: 1440, height: 960 },
    acceptDownloads: true,
  },
});
