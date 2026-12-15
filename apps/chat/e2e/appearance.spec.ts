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

test("comfortable density makes navigation roomier and persists", async ({
  page,
}) => {
  await openSettings(page);
  const item = page.getByRole("link", {
    name: en.Agent.newChat,
    exact: true,
    includeHidden: true,
  });
  const minimum = await item.evaluate((element) => element.clientHeight);
  const density = page.getByRole("radiogroup", { name: t.density });
  await density.getByText(t.densities.comfortable).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-density",
    "comfortable",
  );
  const enlarged = await item.evaluate((element) => element.clientHeight);
  expect(enlarged).toBeGreaterThan(minimum);

  await page.reload();
  await expect
    .poll(() => item.evaluate((element) => element.clientHeight))
    .toBe(enlarged);
});

test("reduce motion applies regardless of the system setting", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openSettings(page);
  await page
    .getByRole("switch", { name: new RegExp(`^${t.reduceMotion}`) })
    .press("Space");

  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  await expect(page.getByRole("dialog", { name: en.Shell.settings })).toHaveCSS(
    "transition-duration",
    "0s",
  );
});

test("settings follows the system reduced-motion preference by default", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSettings(page);

  await expect(page.locator("html")).toHaveAttribute("data-motion", "system");
  await expect(page.getByRole("dialog", { name: en.Shell.settings })).toHaveCSS(
    "transition-duration",
    "0s",
  );
});
