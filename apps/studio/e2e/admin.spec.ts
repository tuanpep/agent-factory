import { expect, test, type Page } from "@playwright/test";

import { mergeMessages } from "@xone/ui/i18n/messages";

import sharedEn from "../../../packages/ui/src/messages/en.json";
import sharedVi from "../../../packages/ui/src/messages/vi.json";
import ownEn from "../messages/en.json";
import ownVi from "../messages/vi.json";
import { admin } from "./seed";

const en = mergeMessages(sharedEn, ownEn) as typeof ownEn & typeof sharedEn;
const vi = mergeMessages(sharedVi, ownVi) as typeof ownVi & typeof sharedVi;

const password = "chat-fixture-password";

test.describe.configure({ mode: "serial" });
test.use({ storageState: { cookies: [], origins: [] } });

async function signIn(page: Page, email: string, locale: "en" | "vi") {
  const copy = locale === "vi" ? vi : en;
  await page.goto("/login");
  await page.getByRole("textbox", { name: copy.Auth.email }).fill(email);
  await page
    .getByRole("button", { name: copy.Auth.continue, exact: true })
    .click();
  await page
    .getByLabel(copy.Auth.password)
    .first()
    .fill(email === admin.email ? admin.password : password);
  await page
    .getByRole("button", { name: copy.Auth.submit, exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === "/");
}

for (const locale of ["en", "vi"] as const) {
  const copy = locale === "vi" ? vi : en;

  test(`admin opens Admin and old addresses redirect (${locale})`, async ({
    page,
    baseURL,
  }) => {
    await page
      .context()
      .addCookies([{ name: "DX_LOCALE", value: locale, url: baseURL! }]);
    await signIn(page, admin.email, locale);
    await expect(
      page.getByRole("link", { name: copy.Shell.openAdmin }),
    ).toBeVisible();
    await page.goto("/users");
    await expect(page).toHaveURL(/\/admin\/users/);
    await expect(
      page.getByRole("heading", { level: 1, name: copy.Users.title }),
    ).toBeVisible();
    await page.goto("/admin/providers");
    await expect(
      page.getByRole("heading", { level: 1, name: copy.Shell.areas.models }),
    ).toBeVisible();
  });

  test(`builder is refused at an Admin address (${locale})`, async ({
    page,
    baseURL,
  }) => {
    await page
      .context()
      .addCookies([{ name: "DX_LOCALE", value: locale, url: baseURL! }]);
    await signIn(page, "builder@example.com", locale);
    await expect(
      page.getByRole("link", { name: copy.Shell.openAdmin }),
    ).toHaveCount(0);
    const response = await page.goto("/admin/users");
    expect(response?.status()).toBe(403);
    await expect(
      page.getByRole("heading", { name: copy.Auth.adminOnly }),
    ).toBeVisible();
  });

  test(`workspace admin sees only workspace pages (${locale})`, async ({
    page,
    baseURL,
  }) => {
    await page
      .context()
      .addCookies([{ name: "DX_LOCALE", value: locale, url: baseURL! }]);
    await signIn(page, "workspace-admin@example.com", locale);
    await page.getByRole("link", { name: copy.Shell.openAdmin }).click();
    await expect(page).toHaveURL(/\/admin\/members/);
    await expect(
      page.getByRole("link", { name: copy.Shell.nav.members }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: copy.Shell.nav.users }),
    ).toHaveCount(0);
    const refused = await page.goto("/admin/users");
    expect(refused?.status()).toBe(403);
  });
}
