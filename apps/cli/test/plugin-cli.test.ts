import { expect, setSystemTime, test } from "bun:test"
import { symlink } from "node:fs/promises"
import path from "node:path"

import { AgentPlugin } from "@xone/contracts/agent-plugin"

import { tmpProject } from "../../../packages/agent/test/lib/project"
import { Plugin } from "../src/plugin"
import { runCli, startFactory } from "./lib/harness"

const plugin = { $schema: AgentPlugin.PLUGIN_SCHEMA, name: "shop", version: "1.0" }
const skill = (body: string) => `---\nname: refunds\ndescription: Refund an order.\n---\n${body}\n`
const mcp = {
  $schema: AgentPlugin.MCP_SCHEMA,
  mcpServers: {
    orders: {
      type: "streamable-http",
      url: "https://orders.example.com/mcp",
      headers: { Authorization: "Bearer abc" },
    },
    "local\u001b[2J": { type: "stdio", command: "node" },
  },
}

async function writePlugin(directory: string) {
  const root = path.join(directory, "shop")
  await Bun.write(path.join(root, "plugin.json"), JSON.stringify(plugin))
  await Bun.write(path.join(root, "mcp.json"), JSON.stringify(mcp))
  await Bun.write(path.join(root, "skills/refunds/SKILL.md"), skill("Ask for the order number."))
  await Bun.write(path.join(root, "skills/refunds/scripts/refund.sh"), "exit 1\n")
  return root
}

test("sends only the package's own files and leaves out Git data", async () => {
  await using tmp = await tmpProject()
  const root = await writePlugin(tmp.directory)
  for (const name of [".env", ".git/config", "node_modules/a.js", "skills/.env", "skills/refunds/.git/config"])
    await Bun.write(path.join(root, name), "private")
  await symlink(path.join(root, ".env"), path.join(root, "unrelated-link"))
  const upload = await Plugin.read("shop", tmp.directory)
  expect(upload.source).toBe("shop")
  expect(upload.files.map((file) => file.path)).toEqual([
    "plugin.json",
    "mcp.json",
    "skills/refunds/SKILL.md",
    "skills/refunds/scripts/refund.sh",
  ])
})

test.each(["hooks.json", "skills/linked", "skills/refunds/secret.txt"])("refuses a link at %s", async (name) => {
  await using tmp = await tmpProject()
  const root = await writePlugin(tmp.directory)
  await Bun.write(path.join(tmp.directory, "outside/secret.txt"), "secret")
  const target = path.join(tmp.directory, name === "skills/linked" ? "outside" : "outside/secret.txt")
  await symlink(target, path.join(root, name))
  await expect(Plugin.read("shop", tmp.directory)).rejects.toThrow(`'${name}' is a symbolic link`)
})

test("refuses a package over the size or entry limit", async () => {
  await using tmp = await tmpProject()
  const root = await writePlugin(tmp.directory)
  const big = path.join(root, "skills/refunds/big.bin")
  await Bun.write(big, new Uint8Array(AgentPlugin.MAX_PACKAGE_BYTES))
  await expect(Plugin.read("shop", tmp.directory)).rejects.toThrow("is larger than")
  await Bun.file(big).delete()
  await Promise.all(
    Array.from({ length: AgentPlugin.MAX_ENTRIES }, (_, index) =>
      Bun.write(path.join(root, `skills/refunds/many/${index}`), ""),
    ),
  )
  await expect(Plugin.read("shop", tmp.directory)).rejects.toThrow("files and folders")
})

test("previews without saving, applies drafts and leaves an edited one unless it is named", async () => {
  await using factory = await startFactory()
  const root = await writePlugin(factory.directory)
  const run = (...args: string[]) => runCli(factory, factory.directory, ["plugin", ...args])

  const preview = await run("preview", "shop")
  expect(preview).toMatchObject({ exitCode: 0, stderr: "" })
  expect(preview.stdout).toContain("create    skill:refunds\n  files: scripts/refund.sh\n")
  expect(preview.stdout).toContain("create    mcp:orders  https://orders.example.com/mcp\n")
  expect(preview.stdout).toContain("needs a secret for headers: Authorization")
  expect(preview.stdout).toContain("skipped   mcp:local?[2J\n  code_not_run: ")
  expect(preview.stdout).not.toContain("\u001b")
  expect(await factory.client.registry.list()).toEqual([])

  expect(await run("apply", "shop", "mcp:nothing")).toMatchObject({ exitCode: 1, stdout: "" })
  expect(await factory.client.toolbox.list()).toEqual([])

  const applied = await run("apply", "shop")
  expect(applied).toMatchObject({ exitCode: 0, stderr: "" })
  expect(applied.stdout).toContain("created   skill:refunds")
  expect(applied.stdout).toContain("Wrote 2 drafts. Nothing was published.")

  const [item] = await factory.client.registry.list()
  const current = await factory.client.registry.get(item!.id)
  if (current.kind !== "skill") throw new Error("Expected a skill")
  await factory.client.registry.update(current.id, {
    kind: "skill",
    name: current.name,
    description: "Edited here.",
    category: current.category,
    spec: { body: current.spec.body },
    revision: current.revision,
  })
  await Bun.write(path.join(root, "skills/refunds/SKILL.md"), skill("Ask for the receipt."))
  const kept = await run("apply", "shop")
  expect(kept.stdout).toContain("edited here since the last import")
  expect(kept.stdout).toContain("Wrote 0 drafts.")
  const chosen = await run("apply", "shop", "skill:refunds", "--json")
  expect(JSON.parse(chosen.stdout).items[0]).toMatchObject({ action: "update", applied: true })
})

test("says how to sign in again when writing a skill needs it, and exits 1 on a conflict", async () => {
  await using factory = await startFactory()
  await writePlugin(factory.directory)
  setSystemTime(new Date(Date.now() + 11 * 60_000))
  try {
    const stale = await runCli(factory, factory.directory, ["plugin", "apply", "shop"])
    expect(stale.exitCode).toBe(1)
    expect(stale.stderr).toContain("Nothing was written: writing skills needs a sign-in within the last 10 minutes")
    expect(await factory.client.toolbox.list()).toEqual([])
    const servers = await runCli(factory, factory.directory, ["plugin", "apply", "shop", "mcp:orders"])
    expect(servers).toMatchObject({ exitCode: 0, stderr: "" })
    const fresh = await runCli(factory, factory.directory, ["plugin", "apply", "shop"], { credentials: true })
    expect(fresh).toMatchObject({ exitCode: 0, stderr: "" })
  } finally {
    setSystemTime()
  }
  await factory.client.registry.create({ kind: "skill", name: "other", description: "Ours.", spec: { body: "Ours." } })
  await Bun.write(path.join(factory.directory, "shop/skills/other/SKILL.md"), skill("x").replace("refunds", "other"))
  const conflict = await runCli(factory, factory.directory, ["plugin", "apply", "shop"])
  expect(conflict.exitCode).toBe(1)
  expect(conflict.stdout).toContain("conflict  skill:other\n  name_taken: ")
})
