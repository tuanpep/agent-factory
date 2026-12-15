import { expect, test, type Page } from "@playwright/test";

import { en } from "./messages";
import { openSettings as open } from "./settings";

const t = en.PersonalSettings.appearance;

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

async function openSettings(page: Page) {
  await page.goto("/");
  await open(page, en);
}

test("opens settings in a dialog from the sidebar", async ({ page }) => {
  await openSettings(page);
  await page.getByRole("tab", { name: en.App.language }).click();
  await expect(
    page.getByRole("radiogroup", { name: en.App.language }),
  ).toBeVisible();
});

test("dark mode is kept after a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openSettings(page);
  const body = page.locator("body");
  const light = await body.evaluate(
    (element) => getComputedStyle(element).backgroundColor,
  );
  const scheme = page.getByRole("radiogroup", { name: t.colorScheme });
  await scheme.getByText(t.colorSchemes.dark).click();

  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
  await expect(body).not.toHaveCSS("background-color", light);

  await page.reload();
  await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
});

test("ignores old density and motion cookies", async ({
  page,
  context,
  baseURL,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await context.addCookies([
    { name: "DX_DENSITY", value: "comfortable", url: baseURL },
    { name: "DX_MOTION", value: "reduce", url: baseURL },
  ]);
  await openSettings(page);

  const html = page.locator("html");
  await expect(html).not.toHaveAttribute("data-density");
  await expect(html).not.toHaveAttribute("data-motion");
  const dialog = page.getByRole("dialog", { name: en.Shell.settings });
  await expect(
    dialog.getByRole("radiogroup", { name: t.colorScheme }),
  ).toBeVisible();
  await expect(dialog.getByRole("radiogroup", { name: "Density" })).toHaveCount(
    0,
  );
  await expect(
    dialog.getByRole("switch", { name: /^Reduce motion/ }),
  ).toHaveCount(0);
  await expect(html).toHaveCSS("--chat-nav-padding", /^0?\.375rem$/);
  await expect(html).toHaveCSS("--chat-motion", /^(140ms|0?\.14s)$/);
});

test("settings follows the system reduced-motion preference by default", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSettings(page);

  await expect(page.locator("html")).toHaveCSS("--chat-motion", /^0m?s$/);
  await expect(page.getByRole("dialog", { name: en.Shell.settings })).toHaveCSS(
    "transition-duration",
    "0s",
  );
});
