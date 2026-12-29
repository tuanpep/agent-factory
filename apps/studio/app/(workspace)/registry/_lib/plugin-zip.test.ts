// @vitest-environment node
import { deflateRawSync } from "node:zlib";
import { expect, it } from "vitest";

import { readPluginZip } from "./plugin-zip";
import { zip } from "./plugin-zip.fixture";

const text = (content: string) => Buffer.from(content, "base64").toString();

it("lists the files and strips a single wrapping folder", async () => {
  const read = await readPluginZip(
    zip([
      { path: "demo/", data: "" },
      { path: "demo/plugin.json", data: "{}" },
      {
        path: "demo/skills/a/SKILL.md",
        data: "hello",
        deflated: deflateRawSync("hello"),
      },
      { path: "__MACOSX/demo/._plugin.json", data: "x" },
      { path: "demo/.DS_Store", data: "x" },
    ]),
  );
  expect(
    read.ok && read.files.map((file) => [file.path, text(file.content)]),
  ).toEqual([
    ["plugin.json", "{}"],
    ["skills/a/SKILL.md", "hello"],
  ]);
});

it("keeps the folders of a package that is not wrapped", async () => {
  const read = await readPluginZip(zip([{ path: "plugin.json", data: "{}" }]));
  expect(read.ok && read.files[0]?.path).toBe("plugin.json");
});

it.each([
  "../plugin.json",
  "/etc/passwd",
  "a/../b",
  "a//b",
  "./a",
  "a\\b",
  "C:/a",
  "a\nb",
])("refuses the path %j", async (path) => {
  const read = await readPluginZip(zip([{ path, data: "x" }]));
  expect(read).toMatchObject({ ok: false, error: "unsafePath" });
});

it("refuses a symlink entry", async () => {
  const read = await readPluginZip(
    zip([{ path: "link", data: "/etc/passwd", mode: 0o120777 }]),
  );
  expect(read).toEqual({ ok: false, error: "link", path: "link" });
});

it("stops inflating at the limit, whatever size the zip declares", async () => {
  const bomb = deflateRawSync(Buffer.alloc(5_000_000));
  const read = await readPluginZip(
    zip([{ path: "a", data: "", deflated: bomb }]),
    { bytes: 100_000, files: 10 },
  );
  expect(read).toEqual({ ok: false, error: "tooLarge" });
});

it("counts the limit over all files", async () => {
  const entry = (path: string) => ({
    path,
    data: "",
    deflated: deflateRawSync(Buffer.alloc(600)),
  });
  const read = await readPluginZip(zip([entry("a"), entry("b")]), {
    bytes: 1000,
    files: 10,
  });
  expect(read).toEqual({ ok: false, error: "tooLarge" });
});

it("refuses too many files, repeated paths, empty and broken archives", async () => {
  const two = [
    { path: "a", data: "x" },
    { path: "b", data: "x" },
  ];
  expect(
    await readPluginZip(zip(two), { bytes: 10_000, files: 1 }),
  ).toMatchObject({ error: "tooManyFiles" });
  expect(
    await readPluginZip(
      zip([
        { path: "a", data: "x" },
        { path: "A", data: "x" },
      ]),
    ),
  ).toMatchObject({ error: "duplicatePath" });
  expect(await readPluginZip(zip([]))).toMatchObject({ error: "empty" });
  expect(await readPluginZip(new Blob(["not a zip"]))).toMatchObject({
    error: "invalidZip",
  });
});
