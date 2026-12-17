import { expect, type Page } from "@playwright/test";

import type { en } from "./messages";

/** Opens the settings dialog, retrying clicks made before hydration. */
export async function openSettings(page: Page, t: typeof en) {
  const dialog = page.getByRole("dialog", { name: t.Shell.settings });
  const item = page.getByRole("menuitem", { name: t.Shell.settings });
  await expect(async () => {
    if (!(await dialog.isVisible())) {
      if (!(await item.isVisible()))
        await page
          .getByRole("button", { name: t.Agent.menu, exact: true })
          .click({ timeout: 2000 });
      await item.click({ timeout: 2000 });
    }
    await expect(dialog).toBeVisible({ timeout: 2000 });
  }).toPass();
  return dialog;
}

export async function chooseEnglish(page: Page, t: typeof en) {
  const dialog = await openSettings(page, t);
  await dialog.getByRole("combobox", { name: t.App.language }).click();
  await page.getByRole("option", { name: "English" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
}
