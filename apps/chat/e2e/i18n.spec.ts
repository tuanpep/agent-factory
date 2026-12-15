import { expect, test } from "@playwright/test";

import { en, vi } from "./messages";
import { chooseEnglish } from "./settings";

test("persists locale in cookie after reload", async ({ page }) => {
  await page.goto("/");
  await chooseEnglish(page, vi);
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(
    page.getByRole("link", { name: en.Agent.newChat, exact: true }),
  ).toBeVisible();
});

test("unsupported cookie falls back to Vietnamese", async ({
  page,
  context,
}) => {
  const { baseURL } = test.info().project.use;
  if (!baseURL) throw new Error("Playwright baseURL is not configured");
  await context.addCookies([{ name: "DX_LOCALE", value: "fr", url: baseURL }]);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
});
