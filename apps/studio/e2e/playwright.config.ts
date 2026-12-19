import path from "node:path";

import { defineConfig, devices } from "@playwright/test";

const studioDir = path.resolve(__dirname, "..");
const repoDir = path.resolve(studioDir, "../..");
const slot = Number(process.env.FACTORY_SLOT ?? 0);
const studioPort = Number(process.env.STUDIO_E2E_PORT ?? 3200 + slot * 10);
const fixturePort = Number(process.env.STUDIO_FIXTURE_PORT ?? studioPort + 1);
const studioURL = `http://127.0.0.1:${studioPort}`;
const fixtureURL = `http://127.0.0.1:${fixturePort}`;
const studioCommand = `bun next build && bun next start --hostname 127.0.0.1 --port ${studioPort}`;

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  use: {
    baseURL: studioURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command: "bun apps/server/test/fixtures/chat-server.ts",
      cwd: repoDir,
      url: `${fixtureURL}/api/health`,
      env: { CHAT_FIXTURE_PORT: String(fixturePort) },
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: studioCommand,
      cwd: studioDir,
      url: studioURL,
      env: { XONE_SERVER_URL: fixtureURL },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
