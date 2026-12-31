import { expect, test } from "@playwright/test";

import { sessionPage } from "./api";
import { en } from "./messages";
import { contrast } from "./colors";

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`keeps text and the send action readable in ${colorScheme} mode`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.route("**/api/agents", (route) =>
      route.fulfill({
        json: [
          {
            id: "agent_1",
            name: "Assistant",
            description: "Helps with everyday work.",
            mode: "primary",
            model: "test",
            tools: [],
          },
        ],
      }),
    );
    await page.route(/\/api\/(runs|sessions)(\?|$)/, (route) =>
      route.fulfill({
        json: new URL(route.request().url()).pathname.endsWith("/sessions")
          ? sessionPage([])
          : [],
      }),
    );
    await page.goto("/");

    await expect(
      page.getByRole("button", {
        name: en.Agent.agentChoice.replace("{name}", "Assistant"),
      }),
    ).toBeVisible();
    const task = page.getByRole("textbox", { name: en.Agent.task });
    await task.fill("List the workspace files");
    const run = page.getByRole("button", { name: en.Agent.run });
    await expect(run).toBeEnabled();
    await expect(page.locator("html")).toHaveAttribute(
      "data-mantine-color-scheme",
      colorScheme,
    );
    const sendContrast = () =>
      run
        .evaluate((element) => {
          const style = getComputedStyle(element);
          return { ink: style.color, surface: style.backgroundColor };
        })
        .then(({ ink, surface }) => contrast(ink, surface));
    const body = await page.locator("body").evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        ink: style.color,
        muted: style.getPropertyValue("--mantine-color-dimmed"),
        surface: style.backgroundColor,
      };
    });
    await expect.poll(sendContrast).toBeGreaterThanOrEqual(4.5);
    await run.hover();
    await expect.poll(sendContrast).toBeGreaterThanOrEqual(4.5);
    expect(contrast(body.ink, body.surface)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(body.muted, body.surface)).toBeGreaterThanOrEqual(4.5);
    const agent = page.getByRole("button", {
      name: "Assistant",
      pressed: true,
    });
    const description = await agent
      .getByText("Helps with everyday work.")
      .evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          ink: style.color,
          surface: style.getPropertyValue("--chat-sidebar"),
          selected: style.getPropertyValue("--chat-selected"),
        };
      });
    for (const surface of [description.surface, description.selected])
      expect(contrast(description.ink, surface)).toBeGreaterThanOrEqual(4.5);
  });
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`the settings button has a visible keyboard focus outline in ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme });
    await page.route(/\/api\/(agents|sessions|runs)(\?|$)/, (route) =>
      route.fulfill({
        json: new URL(route.request().url()).pathname.endsWith("/sessions")
          ? sessionPage([])
          : [],
      }),
    );
    await page.goto("/");

    const selector = page.getByRole("button", {
      name: en.Agent.menu,
      exact: true,
    });
    await expect(selector).toBeVisible();

    // Reach the button with the keyboard rather than focusing it programmatically.
    await expect(async () => {
      await page.keyboard.press("Tab");
      await expect(selector).toBeFocused({ timeout: 100 });
    }).toPass({ timeout: 15_000 });
    await expect(selector).toHaveCSS("outline-width", "2px");
    await expect(selector).toHaveCSS("outline-style", "solid");
    const focus = await selector.evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        outline: style.outlineColor,
        surface: style.getPropertyValue("--chat-sidebar"),
      };
    });
    expect(contrast(focus.outline, focus.surface)).toBeGreaterThanOrEqual(3);
  });
}

test("marks the current page with a neutral fill and bold label", async ({
  page,
}) => {
  await page.goto("/");
  const current = page.getByRole("link", {
    name: en.Agent.newChat,
    exact: true,
  });
  await expect(current).toHaveAttribute("aria-current", "page");
  await expect(current).toHaveCSS("font-weight", "600");
});

test("run history and saved approvals open from the footer menu", async ({
  page,
}) => {
  await page.goto("/");
  const menu = page.getByRole("button", { name: en.Agent.menu });
  await expect(async () => {
    await menu.click({ timeout: 2000 });
    await expect(
      page.getByRole("menuitem", { name: en.Agent.runHistory }),
    ).toBeVisible({ timeout: 2000 });
  }).toPass();
  await expect(
    page.getByRole("menuitem", { name: en.Agent.savedApprovals }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: en.Agent.runHistory }).click();
  await expect(page).toHaveURL(/view=runs/);
  await expect(page.getByRole("note")).toHaveText(en.Agent.aiDisclosure);
});

test("the sidebar collapses, stays collapsed after a reload, and expands", async ({
  page,
}) => {
  await page.goto("/");
  const navigation = page.getByRole("navigation", {
    name: en.Agent.historyLabel,
  });
  const collapse = page.getByRole("button", {
    name: en.Shell.collapseNavigation,
  });
  await expect(navigation).toBeVisible();
  await expect(async () => {
    await collapse.click({ timeout: 2000 });
    await expect(navigation).not.toBeVisible({ timeout: 2000 });
  }).toPass();
  await page.reload();
  const expand = page.getByRole("button", { name: en.Shell.expandNavigation });
  await expect(expand).toBeVisible();
  await expect(navigation).not.toBeVisible();
  await expand.click();
  await expect(navigation).toBeVisible();
});
