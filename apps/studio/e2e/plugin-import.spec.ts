import { expect, test } from "@playwright/test";
import { AgentPlugin } from "@xone/contracts/agent-plugin";

import { zip } from "../app/(workspace)/registry/_lib/plugin-zip.fixture";
import { en } from "./messages";

/** What Next's proxy keeps of a body unless `proxyClientMaxBodySize` says otherwise; the rest is silently dropped. */
const NEXT_DEFAULT_LIMIT = 10 * 1024 * 1024;

test("imports a plugin zip larger than Next's default body limit", async ({
  page,
}) => {
  const t = en.Registry.plugin;
  // The seeded server is reused between local runs, and a name can only be imported as new once.
  const name = `e2e-large-${Date.now()}`;
  const archive = zip([
    {
      path: "plugin.json",
      data: JSON.stringify({
        $schema: AgentPlugin.PLUGIN_SCHEMA,
        name,
        version: "1.0.0",
      }),
    },
    {
      path: `skills/${name}/SKILL.md`,
      data: `---\nname: ${name}\ndescription: A skill with a large reference file.\n---\nRead reference.txt.\n`,
    },
    {
      path: `skills/${name}/reference.txt`,
      // Base64 makes the request a third larger than this.
      data: "reference\n".repeat(900_000),
    },
  ]);

  await page.goto("/registry/import-plugin");
  const sent = async (route: "preview" | "apply") => {
    const response = await page.waitForResponse(`**/api/plugins/${route}`);
    expect(response.status()).toBe(200);
    const { requestBodySize } = await response.request().sizes();
    expect(requestBodySize).toBeGreaterThan(NEXT_DEFAULT_LIMIT);
  };

  const previewed = sent("preview");
  await page
    .locator(`input[type="file"][aria-label="${t.chooseFile}"]`)
    .setInputFiles({
      name: `${name}.zip`,
      mimeType: "application/zip",
      buffer: Buffer.from(await archive.arrayBuffer()),
    });
  await previewed;
  const item = page.locator(`[data-item="skill:${name}"]`);
  await expect(item.getByRole("checkbox", { name })).toBeChecked();

  const applied = sent("apply");
  await page
    .getByRole("button", { name: t.apply.replace("{count}", "1") })
    .click();
  await applied;
  await expect(item.getByText(t.written.create)).toBeVisible();
  await expect(item.getByRole("link", { name: t.openDraft })).toBeVisible();
});
