import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

import { en } from "./messages";
import { admin } from "./seed";

/** Signs in through the form, so it starts without the setup project's session. */
test.use({ storageState: { cookies: [], origins: [] } });
/** The seeded server's scripted model answers one conversation, so a retry would only hide the first failure. */
test.describe.configure({ retries: 0 });

test("a real conversation downloads parent and child artifacts through the Chat proxy after reload", async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  await page.goto("/login");
  await page
    .getByRole("textbox", { name: en.Auth.email })
    .fill(admin.email);
  await page.getByRole("button", { name: en.Auth.continue }).click();
  await page.getByLabel(en.Auth.password).first().fill(admin.password);
  await page.getByRole("button", { name: en.Auth.submit }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await expect(
    page.getByRole("button", {
      name: new RegExp(en.Agent.agentChoice.replace("{name}", ".+")),
    }),
  ).toBeVisible();
  const task = page.getByRole("textbox", { name: en.Agent.task });
  await task.fill("Write a note");
  const [initialArtifacts] = await Promise.all([
    page.waitForResponse((result) =>
      new URL(result.url()).pathname.endsWith("/artifacts"),
    ),
    task.press("Enter"),
  ]);
  expect(await initialArtifacts.json()).toEqual([]);
  await expect(page).toHaveURL(/\?chat=/);
  const link = (filename: string) =>
    page.getByRole("button", {
      name: en.Agent.downloadArtifactNamed.replace("{filename}", filename),
    });
  // Each delegation asks first, then the child asks for its own write.
  for (const filename of [
    "résumé.md",
    "First child",
    "first-child.md",
    "Second child",
    "second-child.md",
  ]) {
    const approval = page
      .getByRole("group", { name: en.Agent.approvalTitle })
      .filter({ hasText: filename });
    if (filename === "first-child.md") {
      // Child approval blocks the parent; its SSE response cannot have finished or reconnected.
      await expect(approval).toBeVisible();
      await expect(link("résumé.md")).toBeVisible();
      await expect(page.getByText("Note written.")).toHaveCount(0);
    }
    await approval
      .getByRole("button", {
        name: en.RunOutcome.approval.approve,
        exact: true,
      })
      .click();
  }
  await expect(link("résumé.md")).toBeVisible();
  await expect(page.getByText("Note written.")).toBeVisible();
  await page.reload();
  const transcript = page.getByRole("region", { name: en.Agent.transcript });
  await expect(
    transcript.getByText("Write a note", { exact: true }),
  ).toHaveCount(1);
  await expect(transcript.getByText("Note written.")).toHaveCount(1);

  async function download(filename: string, content: string) {
    const [file, response] = await Promise.all([
      page.waitForEvent("download"),
      page.waitForResponse((result) =>
        new URL(result.url()).pathname.endsWith("/download"),
      ),
      link(filename).click(),
    ]);
    expect(file.suggestedFilename()).toBe(filename);
    expect(await readFile(await file.path(), "utf8")).toBe(content);
    const url = new URL(response.url());
    expect(response.ok()).toBe(true);
    expect(url.origin).toBe(new URL(baseURL!).origin);
    expect(url.pathname).toMatch(
      /^\/api\/runs\/(run_[\w-]+)\/artifacts\/art_[\w-]+\/download$/,
    );
    return url.pathname.split("/")[3];
  }

  const parent = await download("résumé.md", "# Résumé\r\n");
  await expect(link("first-child.md")).toHaveCount(0);
  await expect(link("second-child.md")).toHaveCount(0);
  await page.getByRole("button", { name: en.Agent.activityLabel }).click();
  const children = page.getByRole("button", {
    name: en.RunOutcome.subagent.open,
    exact: true,
  });
  await expect(children).toHaveCount(2);
  await children.nth(0).click();
  const first = await download("first-child.md", "first");
  await expect(link("second-child.md")).toHaveCount(0);
  await page.getByRole("button", { name: en.Agent.parentActivity }).click();
  await children.nth(1).click();
  const second = await download("second-child.md", "second");
  expect(new Set([parent, first, second]).size).toBe(3);
});
