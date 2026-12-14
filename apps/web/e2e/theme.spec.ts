import { expect, test } from "@playwright/test";

import en from "../messages/en.json";
import { lightColors, rgb } from "./colors";

const primary = rgb(lightColors.colorPrimary);

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

test("uses 32px controls with the brand primary", async ({ page }) => {
  await page.goto("/");

  const task = page.getByRole("textbox", { name: en.Agent.task });
  await task.fill(en.Agent.starters.total);
  await task.focus();
  await expect(task).toHaveCSS("border-color", primary);

  const run = page.getByRole("button", { name: en.Agent.run });
  await expect(run).toHaveCSS("background-color", primary);
  await expect(run).toHaveCSS("height", "32px");
  await expect(run).toHaveCSS("border-radius", "6px");
});

test("the compact language selector has a visible keyboard focus border", async ({
  page,
}) => {
  await page.goto("/");

  const selector = page.getByRole("combobox", { name: en.App.language });
  await expect(selector).toBeEnabled();
  await expect(selector).toHaveCSS("height", "24px");

  // Reach the selector with the keyboard rather than focusing it programmatically.
  for (
    let i = 0;
    i < 10 &&
    !(await selector.evaluate((element) => element === document.activeElement));
    i++
  ) {
    await page.keyboard.press("Tab");
  }
  await expect(selector).toBeFocused();
  await expect(selector).toHaveCSS("border-color", primary);
  await expect(selector).not.toHaveCSS("border-width", "0px");
  await expect(selector).not.toHaveCSS("border-style", "none");
});

test("marks the current page with a neutral fill and brand bar", async ({
  page,
}) => {
  await page.goto("/");
  const current = page.getByRole("link", {
    name: en.Shell.nav.agent,
    exact: true,
  });
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toHaveCSS(
    "background-color",
    rgb(lightColors.colorFillSelected),
  );
  const bar = await current.evaluate(
    (element) => getComputedStyle(element, "::before").backgroundColor,
  );
  expect(bar).toBe(primary);
});
