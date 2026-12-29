// @vitest-environment node
import { expect, it } from "vitest";

import { readPluginZip, writePluginZip } from "./plugin-zip";

it("writes a zip that reads back with the same paths and bytes", async () => {
  const files = [
    { path: "plugin.json", content: btoa('{"name":"demo"}') },
    { path: "skills/a/SKILL.md", content: btoa("text ".repeat(500)) },
    { path: "skills/a/data.bin", content: btoa("\u0000\u00ff\u0001") },
    { path: "skills/a/empty", content: "" },
  ];
  const archive = await writePluginZip(files);
  expect(await readPluginZip(archive)).toEqual({ ok: true, files });
  // The repeated text was deflated.
  expect(archive.size).toBeLessThan(1500);
});
