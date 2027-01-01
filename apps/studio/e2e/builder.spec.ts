import { expect, test, type Page } from "@playwright/test";

import { en } from "./messages";
import { admin } from "./seed";

test.use({ storageState: { cookies: [], origins: [] } });

async function signIn(page: Page, email: string) {
  await page
    .context()
    .addCookies([
      { name: "DX_LOCALE", value: "en", url: test.info().project.use.baseURL! },
    ]);
  await page.goto("/login");
  await page.getByRole("textbox", { name: en.Auth.email }).fill(email);
  await page
    .getByRole("button", { name: en.Auth.continue, exact: true })
    .click();
  await page.getByLabel(en.Auth.password).first().fill(admin.password);
  await page.getByRole("button", { name: en.Auth.submit, exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/");
}

test("a builder goes from a description to a submitted release", async ({
  page,
  browser,
}) => {
  test.slow();
  await signIn(page, "builder@example.com");

  await page.goto("/agents/draft");
  await page
    .getByRole("textbox", { name: en.Agents.suggest.description })
    .fill("Answer questions about returns.");
  await page
    .getByRole("button", { name: en.Agents.suggest.suggest, exact: true })
    .click();
  await expect(
    page.getByRole("checkbox", { name: "files: list_files" }),
  ).toBeChecked();
  await expect(
    page.getByRole("checkbox", { name: "Refund window" }),
  ).toBeChecked();
  await page
    .getByRole("button", { name: en.Agents.suggest.create, exact: true })
    .click();
  await expect(page).toHaveURL(/\/agents\/agt_/, { timeout: 20_000 });
  const agentID = new URL(page.url()).pathname.split("/").at(-1)!;

  // The saved case is theirs to see and run.
  await page.goto(`/agents/${agentID}?tab=tests`);
  await expect(page.getByText("Refund window")).toBeVisible();
  await page
    .getByRole("button", { name: en.Agents.tests.run, exact: true })
    .click();
  await expect(
    page.getByText(en.Agents.tests.status.passed).first(),
  ).toBeVisible();

  const submit = en.Agents.workbench.submit.replace("{version}", "1");
  await page.getByRole("button", { name: submit }).click();
  await page.getByRole("dialog").getByRole("button", { name: submit }).click();
  await expect(
    page.getByText(
      en.Agents.workbench.status.awaiting.replace("{version}", "1"),
    ),
  ).toBeVisible();
  // Nothing went live, and there is no way to make it live from here.
  await expect(
    page.getByText(en.Agents.workbench.status.nothingLive),
  ).toBeVisible();
  await expect(
    page.getByRole("button", {
      name: en.Agents.workbench.makeLive.replace("{version}", "1"),
    }),
  ).toHaveCount(0);
  const own = await page.request.post(`/api/approvals/${agentID}.1/approve`, {
    data: {},
    headers: { origin: new URL(page.url()).origin },
  });
  expect(own.status()).toBe(403);

  // A second person finds it waiting.
  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const review = await context.newPage();
  await signIn(review, admin.email);
  await review.goto("/admin/approvals");
  await expect(
    review.getByRole("main").getByText("Returns helper").first(),
  ).toBeVisible();
  await context.close();
});
