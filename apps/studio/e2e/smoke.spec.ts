import { expect, test, type Page } from "@playwright/test";

import en from "../messages/en.json";

const email = "admin@example.com";
const password = "chat-fixture-password";

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

async function signIn(page: Page) {
  await page.goto("/login");
  await expect(
    page.getByRole("heading", { level: 1, name: en.Auth.title }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: en.Auth.email }).fill(email);
  await page
    .getByRole("textbox", { name: en.Auth.password, exact: true })
    .fill(password);
  await page.getByRole("button", { name: en.Auth.submit }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(
    page.getByRole("heading", { level: 1, name: en.Overview.title }),
  ).toBeVisible();
}

test("login sets the session cookie and returns to the requested page", async ({
  page,
  context,
  baseURL,
}) => {
  await page.goto("/agents");
  await expect(page).toHaveURL(/\/login\?next=%2Fagents$/);
  await page.getByRole("textbox", { name: en.Auth.email }).fill(email);
  await page
    .getByRole("textbox", { name: en.Auth.password, exact: true })
    .fill(password);
  await page.getByRole("button", { name: en.Auth.submit }).click();
  await page.waitForURL((url) => url.pathname === "/agents");
  await expect(
    page.getByRole("heading", { level: 1, name: en.Agents.title }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "assistant", exact: true }),
  ).toBeVisible();
  const session = (await context.cookies(baseURL)).find(
    (cookie) => cookie.name === "xone_session",
  );
  expect(session?.httpOnly).toBe(true);
});

test("agents list filters the seeded agents through URL state", async ({
  page,
}) => {
  await signIn(page);
  await page
    .getByRole("navigation", { name: "Navigation" })
    .getByRole("link", { name: en.Shell.nav.agents, exact: true })
    .click();
  await expect(page).toHaveURL(/\/agents$/);
  await expect(
    page.getByRole("link", { name: "writer", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("textbox", { name: en.Agents.searchLabel })
    .fill("writer");
  await expect(page).toHaveURL(/q=writer/);
  await expect(
    page.getByRole("link", { name: "writer", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "assistant", exact: true }),
  ).toHaveCount(0);
});

test("agent editor saves changes and keeps them across reload", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/agents");
  await page.getByRole("link", { name: "writer", exact: true }).click();
  await expect(page).toHaveURL(/\/agents\/[^/]+$/);
  await expect(
    page.getByRole("heading", { level: 1, name: "writer" }),
  ).toBeVisible();

  const description = page.getByRole("textbox", {
    name: en.Agents.description,
  });
  const prompt = page.getByRole("textbox", { name: en.Agents.prompt });
  await description.fill("Playwright smoke description");
  await prompt.fill("Playwright smoke prompt");
  await page.getByRole("button", { name: en.Common.save }).click();
  await expect(
    page.getByRole("status").filter({ hasText: en.Components.save.saved }),
  ).toBeVisible();

  await page.reload();
  await expect(description).toHaveValue("Playwright smoke description");
  await expect(prompt).toHaveValue("Playwright smoke prompt");
});

test("publishes a toolbox draft and exposes its tool in the catalog", async ({
  page,
  baseURL,
}) => {
  await signIn(page);
  const stamp = Date.now().toString(36);
  const name = `smoke-${stamp}`;
  const prefix = `smoke${stamp}`;
  const origin = new URL(baseURL!).origin;
  const createdResponse = await page.request.post(
    new URL("/api/toolboxes", origin).href,
    {
      headers: { Origin: origin },
      data: {
        name,
        description: "Toolbox created by the Studio Playwright smoke",
        category: "common",
        prefix,
        enabled: true,
        sources: [
          {
            type: "native",
            id: "core",
            name: "Core tools",
            tools: ["get_current_time"],
          },
        ],
      },
    },
  );
  expect(createdResponse.ok()).toBeTruthy();
  const created = (await createdResponse.json()) as { id: string };

  await page.goto(`/toolboxes/${created.id}?tab=versions`);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(
    page.getByText(en.Toolboxes.versions.review.publishTitle),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: en.Toolboxes.versions.review.publish,
      exact: true,
    })
    .click();
  await expect(
    page
      .getByRole("region", { name: en.Toolboxes.versions.status.title })
      .getByText(/^Published version v\d+$/),
  ).toBeVisible();

  await page.goto("/catalog");
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toBeVisible();
  await expect(
    row.getByRole("button", {
      name: en.Catalog.table.openTool.replace("{name}", "get_current_time"),
    }),
  ).toBeVisible();
});

test("logout clears the session and sends protected pages back to login", async ({
  page,
  context,
  baseURL,
}) => {
  await signIn(page);
  await page.getByRole("button", { name: en.Shell.accountMenu }).click();
  await page.getByRole("button", { name: en.Shell.logout }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(
    (await context.cookies(baseURL)).find(
      (cookie) => cookie.name === "xone_session",
    ),
  ).toBeUndefined();
  await page.goto("/agents");
  await expect(page).toHaveURL(/\/login\?next=%2Fagents$/);
});
