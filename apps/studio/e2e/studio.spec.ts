import { expect, test } from "@playwright/test";

import { en } from "./messages";

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the workspace sends a visitor to the login page", async ({ page }) => {
    await page.goto("/agents");
    await expect(page).toHaveURL(/\/login/);
  });
});

test("lists the seeded agents and opens one", async ({ page }) => {
  await page.goto("/agents");
  const main = page.getByRole("main");
  await expect(
    main.getByRole("link", { name: "writer", exact: true }),
  ).toBeVisible();
  await main.getByRole("link", { name: "assistant", exact: true }).click();
  // `next dev` compiles the detail route on this first visit: about 3 s idle, over the default 5 s under load.
  await expect(page).toHaveURL(/\/agents\/agt_/, { timeout: 20_000 });
  await expect(
    page.getByRole("heading", { level: 1, name: /assistant/ }),
  ).toBeVisible();
});

test("lists the seeded toolbox", async ({ page }) => {
  await page.goto("/toolboxes");
  await expect(
    page.getByRole("main").getByRole("link", { name: "files", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { level: 1, name: en.Shell.areas.tools }),
  ).toBeVisible();
});
