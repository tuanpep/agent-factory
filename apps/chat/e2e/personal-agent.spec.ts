import { expect, test } from "@playwright/test";

import { en } from "./messages";

/** Sam has no Studio access and is the one person allowed to make agents; the other specs run as the admin. */
const sam = { email: "sam@example.com", password: "chat-fixture-password" };

test.use({ storageState: { cookies: [], origins: [] } });

test("someone who never used Studio makes, tries, saves and schedules an agent", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  const signedIn = await page.request.post("/api/auth/login", {
    data: sam,
    headers: { origin },
  });
  expect(signedIn.ok()).toBe(true);
  await page
    .context()
    .addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL! }]);

  await page.goto("/directory");
  await page.getByRole("link", { name: en.Maker.title }).click();
  await page.getByLabel(en.Maker.describe).fill("Answer returns questions");
  await page.getByRole("button", { name: en.Maker.propose }).click();
  await expect(page.getByLabel(en.Maker.name)).toHaveValue("Returns helper");
  await expect(page.getByText(en.Maker.cannotChange)).toBeVisible();
  await page.getByLabel(en.Maker.tryLabel).fill("How long do I have?");
  await page.getByRole("button", { name: en.Maker.try, exact: true }).click();
  await expect(page.getByText("You have 30 days.")).toBeVisible();

  // Leaving now keeps nothing.
  await page.goto("/directory");
  await expect(page.getByRole("link", { name: en.Maker.title })).toBeVisible();
  await expect(page.getByText("Returns helper")).toHaveCount(0);

  await page.getByRole("link", { name: en.Maker.title }).click();
  await page.getByLabel(en.Maker.describe).fill("Answer returns questions");
  await page.getByRole("button", { name: en.Maker.propose }).click();
  await expect(page.getByLabel(en.Maker.name)).toHaveValue("Returns helper");
  await page.getByRole("button", { name: en.Maker.save, exact: true }).click();
  await page.waitForURL(/\/agents\/agt_/);

  await page.getByLabel(en.Schedules.task).fill("Summarise new returns");
  await page.getByRole("button", { name: en.Schedules.add }).click();
  await expect(
    page.getByRole("button", { name: en.Schedules.pause }),
  ).toBeVisible();
  await page.getByRole("button", { name: en.Schedules.pause }).click();
  await expect(page.getByText(en.Schedules.paused)).toBeVisible();

  await page.goto("/directory");
  await expect(page.getByText("Returns helper")).toBeVisible();
  // Other specs keep agents of Sam's too, so the label is read from this one's card.
  await expect(
    page
      .locator(".mantine-Card-root", { hasText: "Returns helper" })
      .getByText(en.Maker.personal, { exact: true }),
  ).toBeVisible();
});

test("the action is not offered, and the API refuses, outside the team", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await page.request.post("/api/auth/login", {
    data: { email: "admin@example.com", password: sam.password },
    headers: { origin },
  });
  await page
    .context()
    .addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL! }]);
  await page.goto("/directory");
  await expect(
    page.getByRole("heading", { name: en.Directory.title }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: en.Maker.title })).toHaveCount(0);
  expect((await page.request.get("/api/personal-agents")).status()).toBe(403);
});
