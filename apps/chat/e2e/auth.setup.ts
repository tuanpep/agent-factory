import { expect, test as setup } from "@playwright/test";

import { admin, sessionFile } from "./seed";

/** Signs in once through the Chat proxy, so every spec runs as the seeded administrator. */
setup("signs in to the seeded server", async ({ page, baseURL }) => {
  const response = await page.request.post("/api/auth/login", {
    data: admin,
    headers: { origin: new URL(baseURL!).origin },
  });
  expect(response.ok()).toBe(true);
  await page.context().addCookies([{ name: "DX_LOCALE", value: "vi", url: baseURL! }]);
  await page.context().storageState({ path: sessionFile });
});
