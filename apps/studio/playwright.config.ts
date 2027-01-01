import { defineConfig, devices } from "@playwright/test";

import { idpPort, sessionFile } from "./e2e/seed";

const port = Number(process.env.PORT ?? 3102);
const baseURL = `http://localhost:${port}`;
const serverPort = Number(process.env.STUDIO_FIXTURE_PORT ?? 3149);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], storageState: sessionFile },
      dependencies: ["setup"],
    },
  ],
  /** The seeded server (the one Chat's tests use), then the site that proxies to it. CI tests the production build. */
  webServer: [
    {
      command: "bun run ../server/test/fixtures/chat-server.ts",
      env: {
        CHAT_FIXTURE_PORT: String(serverPort),
        STUDIO_FIXTURE_ORIGIN: baseURL,
        STUDIO_FIXTURE_IDP_PORT: String(idpPort),
      },
      port: serverPort,
      reuseExistingServer: !process.env.CI,
      gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    },
    {
      command: process.env.CI
        ? `bun run build && bun run start --port ${port}`
        : `bun run dev --port ${port}`,
      env: { XONE_SERVER_URL: `http://127.0.0.1:${serverPort}` },
      url: baseURL,
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
    },
  ],
});
