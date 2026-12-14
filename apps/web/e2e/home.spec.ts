import { expect, test } from "@playwright/test";

import en from "../messages/en.json";
import vi from "../messages/vi.json";

test("shows the Vietnamese agent console by default", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: vi.Agent.title }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: vi.Shell.nav.agent, exact: true }),
  ).toBeVisible();
});

test("switches to English", async ({ page }) => {
  await page.goto("/");
  await page
    .getByRole("combobox", { name: vi.App.language })
    .selectOption("en");
  await expect(
    page.getByRole("link", { name: en.Shell.nav.agent, exact: true }),
  ).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});
