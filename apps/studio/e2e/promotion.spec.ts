import { expect, test, type Page } from "@playwright/test";

import { en } from "./messages";
import { admin } from "./seed";

test.use({ storageState: { cookies: [], origins: [] } });

async function signIn(page: Page, email: string, baseURL: string) {
  await page
    .context()
    .addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  await page.goto("/login");
  await page.getByRole("textbox", { name: en.Auth.email }).fill(email);
  await page
    .getByRole("button", { name: en.Auth.continue, exact: true })
    .click();
  await page.getByLabel(en.Auth.password).first().fill(admin.password);
  await page.getByRole("button", { name: en.Auth.submit, exact: true }).click();
  await expect(page).toHaveURL((url) => url.pathname === "/");
}

test("a builder improves a promotion and an Admin approves exactly that version", async ({
  page,
  browser,
  baseURL,
}) => {
  const name = "Opening hours helper";
  await signIn(page, "builder@example.com", baseURL!);
  await page.goto("/promotions");
  await page.getByRole("link", { name }).click();
  await expect(page.getByText(en.PromotionSummary.noResults)).toBeVisible();

  await page
    .getByRole("textbox", { name: en.Promotions.caseName })
    .fill("Opening time");
  await page
    .getByRole("textbox", { name: en.Promotions.caseTask })
    .fill("When do you open?");
  await page
    .getByRole("textbox", { name: en.Promotions.caseContains })
    .fill("nine");
  await page.getByRole("button", { name: en.Promotions.save }).click();
  await expect(page.getByText("Opening time: When do you open?")).toBeVisible();
  await page.getByRole("combobox", { name: en.Promotions.model }).click();
  await page
    .getByRole("option", { name: en.Promotions.models.scripted })
    .click();
  await page.getByRole("button", { name: en.Promotions.runTests }).click();
  await expect(
    page.getByText(en.PromotionSummary.passed, { exact: true }),
  ).toBeVisible();

  const context = await browser.newContext({
    storageState: { cookies: [], origins: [] },
  });
  const review = await context.newPage();
  await signIn(review, admin.email, baseURL!);
  await review.goto("/admin/approvals");
  await review
    .getByRole("button", {
      name: en.Approvals.reviewLabel.replace("{name}", name),
    })
    .click();
  const dialog = review.getByRole("dialog");
  await expect(
    dialog.getByText(en.PromotionSummary.passed, { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText(en.PromotionSummary.outdated)).toHaveCount(0);
  await dialog
    .getByRole("button", { name: en.RequestReview.approve, exact: true })
    .click();
  await expect(
    review.getByText(en.Approvals.notices.approved.replace("{name}", name)),
  ).toBeVisible();
  await context.close();

  await page.reload();
  await expect(page.getByText(en.Promotions.states.approved)).toBeVisible();
});
