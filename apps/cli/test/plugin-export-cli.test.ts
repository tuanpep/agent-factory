import { expect, test } from "bun:test"
import { mkdir, readFile, readdir, symlink } from "node:fs/promises"
import path from "node:path"

import { AgentPlugin } from "@xone/contracts/agent-plugin"

import { httpMcp } from "../../../packages/builder/test/lib/http-mcp"
import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Plugin } from "../src/plugin"
import { runCli, startFactory } from "./lib/harness"

const manifest = { $schema: AgentPlugin.PLUGIN_SCHEMA, name: "shop", version: "1.0" }
const skill = [
  "---",
  "name: refunds",
  "description: Refund an order.",
  "license: Apache-2.0",
  "compatibility: Needs a shell.",
  "---",
  "Ask.",
  "",
].join("\n")

/** Imports a plugin through the CLI and publishes both drafts. */
async function seed(factory: Awaited<ReturnType<typeof startFactory>>, url: string) {
  const root = path.join(factory.directory, "source")
  await Bun.write(path.join(root, "plugin.json"), JSON.stringify(manifest))
  await Bun.write(path.join(root, "skills/refunds/SKILL.md"), skill)
  await Bun.write(path.join(root, "skills/refunds/scripts/refund.sh"), "exit 1\n")
  const orders = { type: "streamable-http", url, headers: { "X-Team": "shop", Authorization: "Bearer abc" } }
  await Bun.write(
    path.join(root, "mcp.json"),
    JSON.stringify({ $schema: AgentPlugin.MCP_SCHEMA, mcpServers: { orders } }),
  )
  expect(await runCli(factory, factory.directory, ["plugin", "apply", "source"])).toMatchObject({ exitCode: 0 })
  const [item] = await factory.client.registry.list()
  await factory.client.registry.publish(item!.id, {})
  const [box] = await factory.client.toolbox.list()
  await factory.client.toolbox.testSource(box!.id)
  await factory.client.toolbox.publish(box!.id)
  return { skillID: item!.id, toolboxID: box!.id }
}

const tree = async (root: string) =>
  Object.fromEntries((await Plugin.read(".", root)).files.map((file) => [file.path, file.content]))

test("exports published items to a folder that imports back as the same items", async () => {
  await using mcp = httpMcp()
  await using factory = await startFactory()
  const ids = await seed(factory, mcp.url)
  const run = (...args: string[]) => runCli(factory, factory.directory, ["plugin", "export", ...args])

  const exported = await run("skill:refunds", "mcp:orders", "--name", "shop", "--version", "1.0", "--out", "out")
  expect(exported).toMatchObject({ exitCode: 0, stderr: "" })
  expect(exported.stdout).toContain(`included  skill:refunds  version 1  (${ids.skillID})\n`)
  expect(exported.stdout).toContain(`included  mcp:orders  version 2  (${ids.toolboxID})\n`)
  expect(exported.stdout).toContain("Wrote 4 files to out.")
  const out = path.join(factory.directory, "out")
  const written = await readFile(path.join(out, "skills/refunds/SKILL.md"), "utf8")
  expect(written).toContain("license: Apache-2.0")
  expect(written).toContain("compatibility: Needs a shell.")

  const pulled = await runCli(factory, factory.directory, ["skill", "pull", "refunds", "--format", "json"])
  expect(JSON.parse(pulled.stdout)).toMatchObject({ license: "Apache-2.0", compatibility: "Needs a shell." })

  await using other = await startFactory()
  const imported = await runCli(other, factory.directory, ["plugin", "apply", "out"])
  expect(imported).toMatchObject({ exitCode: 0, stderr: "" })
  const [item] = await other.client.registry.list()
  await other.client.registry.publish(item!.id, {})
  const [box] = await other.client.toolbox.list()
  await other.client.toolbox.testSource(box!.id)
  await other.client.toolbox.publish(box!.id)
  const again = ["plugin", "export", item!.id, box!.id, "--name", "shop", "--version", "1.0", "--out", "again"]
  expect(await runCli(other, factory.directory, again)).toMatchObject({ exitCode: 0, stderr: "" })
  expect(await tree(path.join(factory.directory, "again"))).toEqual(await tree(out))

  const full = await run(ids.skillID, "--name", "shop", "--out", "out")
  expect(full.exitCode).toBe(1)
  expect(full.stderr).toContain("'out' exists and is not an empty folder")
  expect(await readFile(path.join(out, "skills/refunds/SKILL.md"), "utf8")).toBe(written)
})

test("prints every omission and exits 1 when a listed item is left out", async () => {
  await using factory = await startFactory()
  await factory.client.registry.create({ kind: "skill", name: "other", description: "Ours.", spec: { body: "Ours." } })
  await factory.client.registry.create({ kind: "skill", name: "ready", description: "Ours.", spec: { body: "Ours." } })
  const ready = (await factory.client.registry.list()).find((item) => item.name === "ready")!
  await factory.client.registry.publish(ready.id, {})
  const run = (...args: string[]) => runCli(factory, factory.directory, ["plugin", "export", ...args, "--name", "shop"])

  const none = await run("skill:ready@9", "--out", "none")
  expect(none.exitCode).toBe(1)
  expect(none.stdout).toContain("not_published: ")
  expect(none.stdout).toContain("Nothing to export; nothing was written.")
  expect(await readdir(factory.directory)).not.toContain("none")

  const some = await run("skill:ready@9", "skill:other", "--out", "some", "--json")
  expect(some.exitCode).toBe(1)
  const report = JSON.parse(some.stdout)
  expect(report).toMatchObject({ out: "some", included: [{ name: "other" }], omitted: [{ name: "ready" }] })
  expect(report.files).toBeUndefined()
  expect((await readdir(path.join(factory.directory, "some"))).toSorted()).toEqual(["plugin.json", "skills"])

  expect(await run("skill:ready")).toMatchObject({ exitCode: 2 })
  expect(await run("skill:ready@x", "--out", "bad")).toMatchObject({ exitCode: 2 })
})

const file = (name: string) => ({ path: name, content: Buffer.from("x").toString("base64") })

test.each([
  ["../evil"],
  ["skills/a/../../../evil"],
  ["/tmp/evil"],
  ["skills\\..\\evil"],
  ["C:/evil"],
  ["skills/a/./b"],
  ["skills/a//b"],
  [".bashrc"],
  ["skills/a"],
  ["skills/a/.GIT/config"],
  ["skills/a/b\u001b"],
  ["plugin.json"],
  ["PLUGIN.JSON"],
])("writes nothing when the server sends the path %j", async (name) => {
  await using tmp = await tmpProject()
  const before = await readdir(tmp.directory)
  await expect(Plugin.write([file("plugin.json"), file(name)], "out", tmp.directory)).rejects.toThrow(
    "nothing was written",
  )
  expect(await readdir(tmp.directory)).toEqual(before)
})

test("does not write through a link as the target or inside it", async () => {
  await using tmp = await tmpProject()
  const outside = path.join(tmp.directory, "outside")
  await mkdir(outside)
  await mkdir(path.join(tmp.directory, "out"))
  await symlink(outside, path.join(tmp.directory, "linked"))
  await symlink(outside, path.join(tmp.directory, "out/skills"))
  for (const target of ["linked", "linked/", "out"])
    await expect(Plugin.write([file("skills/a/SKILL.md")], target, tmp.directory)).rejects.toThrow(
      "not an empty folder",
    )
  expect(await readdir(outside)).toEqual([])
})
