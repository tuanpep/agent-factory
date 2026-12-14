import { expect, test, type Page } from "@playwright/test";

import en from "../messages/en.json";
import { darkColors, rgb } from "./colors";

const t = en.PersonalSettings.appearance;

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

async function openSettings(page: Page) {
  await page.goto("/");
  await page
    .getByRole("button", { name: en.Shell.settings, exact: true })
    .click();
  await expect(
    page.getByRole("dialog", { name: en.Shell.settings }),
  ).toBeVisible();
}

test("opens settings in a dialog from the sidebar", async ({ page }) => {
  await openSettings(page);
  await page.getByRole("tab", { name: en.App.language }).click();
  await expect(
    page.getByRole("radiogroup", { name: en.App.language }),
  ).toBeVisible();
});

test("dark mode is kept after a reload", async ({ page }) => {
  await openSettings(page);
  const scheme = page.getByRole("radiogroup", { name: t.colorScheme });
  await scheme.getByText(t.colorSchemes.dark).click();

  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
  await expect(page.locator("body")).toHaveCSS(
    "background-color",
    rgb(darkColors.colorBgContainer),
  );

  await page.reload();
  await expect(html).toHaveAttribute("data-mantine-color-scheme", "dark");
});

test("comfortable density enlarges controls on every page", async ({
  page,
}) => {
  await openSettings(page);
  const density = page.getByRole("radiogroup", { name: t.density });
  await density.getByText(t.densities.comfortable).click();
  // Wait for the saved cookie to re-render the page at the new size.
  await expect(page.locator("body")).toHaveCSS("font-size", "15px");

  await page.goto("/");
  const run = page.getByRole("button", { name: en.Agent.run });
  await expect(run).toHaveCSS("height", "36px");
  await expect(page.locator("body")).toHaveCSS("font-size", "15px");
});

test("reduce motion applies regardless of the system setting", async ({
  page,
}) => {
  await openSettings(page);
  await page
    .getByRole("switch", { name: new RegExp(`^${t.reduceMotion}`) })
    .click();

  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduce");
  const button = page.getByRole("button", {
    name: en.Shell.collapseNavigation,
  });
  await expect(button).toHaveCSS("transition-duration", "0s");
});
