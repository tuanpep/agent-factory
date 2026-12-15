import { expect, test } from "@playwright/test";

import { vi } from "./messages";

test("the OpenUI preview is not found in production", async ({ page }) => {
  test.skip(!process.env.CI, "The local test server runs in development.");

  // The streamed app shell can send headers before the not-found UI renders.
  await page.goto("/openui-preview");
  await expect(
    page.getByRole("heading", { name: vi.Status.notFound }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "OpenUI preview" }),
  ).toHaveCount(0);
});

test.describe("OpenUI development preview", () => {
  test.skip(!!process.env.CI, "The CI server runs a production build.");

  test("compares equivalent answers, stacks on mobile, and falls back without network calls", async ({
    page,
    baseURL,
  }) => {
    const unexpectedRequests: string[] = [];
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === baseURL && !url.pathname.startsWith("/api/")) {
        return route.continue();
      }
      unexpectedRequests.push(url.href);
      return route.abort();
    });

    await page.goto("/openui-preview");
    await expect(
      page.getByRole("heading", { level: 1, name: "OpenUI preview" }),
    ).toBeVisible();

    const markdown = page.getByRole("region", {
      name: "Markdown",
      exact: true,
    });
    const openui = page.getByRole("region", {
      name: "OpenUI Lang",
      exact: true,
    });
    const malformed = page.getByRole("region", {
      name: "Malformed OpenUI Lang",
    });

    for (const answer of [markdown, openui, malformed]) {
      await expect(
        answer.getByRole("heading", { name: "Launch readiness" }),
      ).toBeVisible();
      await expect(
        answer.getByText("One of two checks is ready."),
      ).toBeVisible();
      const table = answer.getByRole("table");
      await expect(table.getByRole("columnheader")).toHaveText([
        "Check",
        "Status",
      ]);
      await expect(table.getByRole("row").nth(1).getByRole("cell")).toHaveText([
        "Documentation",
        "Ready",
      ]);
      await expect(table.getByRole("row").nth(2).getByRole("cell")).toHaveText([
        "Accessibility",
        "In review",
      ]);
    }

    await expect(
      openui.getByRole("table").getByRole("columnheader", { name: "Status" }),
    ).toHaveAttribute("scope", "col");
    await expect(
      malformed.getByText(
        "OpenUI output is invalid. Showing Markdown instead.",
      ),
    ).toBeVisible();
    await expect(openui.getByText("Showing Markdown instead.")).toHaveCount(0);
    await expect(
      page.getByText("root = SummaryCard", { exact: false }),
    ).toHaveCount(0);

    const desktopMarkdown = await markdown.boundingBox();
    const desktopOpenUI = await openui.boundingBox();
    expect(desktopOpenUI?.y).toBe(desktopMarkdown?.y);
    expect(desktopOpenUI?.x).toBeGreaterThan(desktopMarkdown?.x ?? Infinity);

    await page.setViewportSize({ width: 360, height: 800 });
    const mobileMarkdown = await markdown.boundingBox();
    const mobileOpenUI = await openui.boundingBox();
    expect(mobileOpenUI?.x).toBe(mobileMarkdown?.x);
    expect(mobileOpenUI?.y).toBeGreaterThan(mobileMarkdown?.y ?? Infinity);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(360);
    expect(unexpectedRequests).toEqual([]);
  });

  test("does not add the preview to regular Chat", async ({ page }) => {
    await page.goto("/");
    await expect(
      page.getByRole("heading", { level: 1, name: vi.Agent.newChat }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: /OpenUI preview/i }),
    ).toHaveCount(0);
  });
});
