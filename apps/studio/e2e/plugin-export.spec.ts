import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { readPluginZip } from "../app/(workspace)/registry/_lib/plugin-zip";
import { en } from "./messages";

test("exports a published skill as a plugin zip with the keyboard on a small screen", async ({
  page,
  baseURL,
}) => {
  const t = en.Registry.pluginExport;
  // The seeded server is reused between local runs.
  const name = `e2e-export-${Date.now()}`;
  const headers = { origin: baseURL! };
  const created = await page.request.post("/api/registry", {
    headers,
    data: {
      kind: "skill",
      name,
      description: "A skill to export.",
      spec: { body: "Say hello." },
    },
  });
  expect(created.ok()).toBe(true);
  const { id } = await created.json();
  const published = await page.request.post(`/api/registry/${id}/versions`, {
    headers,
    data: {},
  });
  expect(published.ok()).toBe(true);

  await page.setViewportSize({ width: 375, height: 720 });
  await page.goto("/registry/export-plugin");
  await page.getByRole("textbox", { name: t.name }).fill(name);
  const checkbox = page.getByRole("checkbox", { name });
  await checkbox.focus();
  await page.keyboard.press("Space");
  await expect(checkbox).toBeChecked();
  await page.getByRole("button", { name: t.export }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(`[data-included="skill:${name}"]`)).toBeVisible();

  const downloading = page.waitForEvent("download");
  await page.getByRole("button", { name: t.download }).focus();
  await page.keyboard.press("Enter");
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(`${name}.zip`);
  const zip = await readPluginZip(
    new Blob([new Uint8Array(await readFile(await download.path()))]),
  );
  expect(zip.ok && zip.files.map((file) => file.path).sort()).toEqual([
    "plugin.json",
    `skills/${name}/SKILL.md`,
  ]);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});
