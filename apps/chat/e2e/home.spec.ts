import { expect, test } from "@playwright/test";

import { en, vi } from "./messages";
import { chooseEnglish } from "./settings";

test("shows the Vietnamese agent console by default", async ({ page }) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: vi.Agent.newChat }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: vi.Agent.newChat, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("note")).toHaveText(vi.Agent.aiDisclosure);
});

test("switches to English", async ({ page }) => {
  await page.goto("/");
  await chooseEnglish(page, vi);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("link", { name: en.Agent.newChat, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("note")).toHaveText(en.Agent.aiDisclosure);
});
