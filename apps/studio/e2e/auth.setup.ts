import { expect, test as setup } from "@playwright/test";

import { en } from "./messages";
import { admin, sessionFile } from "./seed";

setup("signs in through the login page", async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL! }]);
  await page.goto("/login");
  await page.getByRole("textbox", { name: en.Auth.email }).fill(admin.email);
  await page.getByRole("button", { name: en.Auth.continue }).click();
  await page.getByLabel(en.Auth.password).first().fill(admin.password);
  await page
    .getByRole("button", { name: en.Auth.submit, exact: true })
    .click();
  await expect(page).toHaveURL((url) => url.pathname === "/");
  await context.storageState({ path: sessionFile });
});
