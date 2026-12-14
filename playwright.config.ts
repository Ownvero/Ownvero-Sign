import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: /.*\.spec\.ts/,
  timeout: 90000,
  workers: 1,
  projects: ["chromium", "firefox", "webkit"].map((name) => ({
    name,
    use: { browserName: name as "chromium" | "firefox" | "webkit" },
  })),
  use: {
    actionTimeout: 12000,
    baseURL: process.env.APP_URL || "http://127.0.0.1:4317",

    viewport: { width: 1440, height: 960 },
    acceptDownloads: true,
  },
});
