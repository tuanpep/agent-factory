import { expect, test } from "bun:test"
import path from "node:path"

import { ordersManifest, spawnCli, startFactory, writeYaml } from "./lib/harness"

test("the entrypoint passes arguments, environment and directory, and sets output and exit code", async () => {
  await using factory = await startFactory()
  const dir = factory.directory
  await writeYaml(path.join(dir, "orders.yaml"), ordersManifest("http://127.0.0.1:1"))

  const pushed = await spawnCli(factory, dir, ["toolbox", "push", "orders.yaml", "--json"])
  expect(pushed).toMatchObject({ exitCode: 0, stderr: "" })
  expect(JSON.parse(pushed.stdout)).toMatchObject({ created: true, detail: { spec: { name: "orders" } } })

  const failed = await spawnCli(factory, dir, ["toolbox", "validate", "missing.yaml"])
  expect(failed.exitCode).toBe(1)
  expect(failed.stdout).toBe("")
  expect(failed.stderr).toContain("missing.yaml")

  const usage = await spawnCli(factory, dir, ["nonsense"])
  expect(usage.exitCode).toBe(2)
  expect(usage.stderr).toContain("Unknown command 'nonsense'")
}, 15000)
