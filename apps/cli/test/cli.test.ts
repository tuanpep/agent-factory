import { expect, test } from "bun:test"
import path from "node:path"

import { ordersManifest, runCli, startFactory, startUpstream, writeYaml } from "./lib/harness"

test("validate, diff, push, pull and test work against a real server", async () => {
  await using factory = await startFactory()
  await using upstream = await startUpstream()
  const dir = factory.directory
  const manifest = ordersManifest(upstream.url)
  const ordersFile = path.join(dir, "orders.yaml")
  await writeYaml(ordersFile, manifest)

  const local = await runCli(factory, dir, ["toolbox", "validate", "orders.yaml"])
  expect(local.exitCode).toBe(0)
  expect(local.stdout).toContain("Manifest is valid")

  const badFile = path.join(dir, "bad.yaml")
  await writeYaml(badFile, ordersManifest(upstream.url, { prefix: "Bad Prefix" }))
  const bad = await runCli(factory, dir, ["toolbox", "validate", "bad.yaml"])
  expect(bad.exitCode).toBe(1)
  expect(bad.stderr).toContain("prefix")

  const pushed = await runCli(factory, dir, ["toolbox", "push", "orders.yaml", "--json"])
  if (pushed.exitCode !== 0) throw new Error(`${pushed.stderr}\n${pushed.stdout}`)
  const pushedBody = JSON.parse(pushed.stdout) as {
    created: boolean
    detail: { id: string; draftVersion: number; publishedVersion: number | null; spec: { name: string } }
  }
  expect(pushedBody.created).toBe(true)
  expect(pushedBody.detail.draftVersion).toBe(1)
  expect(pushedBody.detail.publishedVersion).toBeNull()
  expect(pushedBody.detail.spec.name).toBe("orders")
  const id = pushedBody.detail.id

  const server = await runCli(factory, dir, ["toolbox", "validate", "orders.yaml", "--server", "--json"])
  expect(server.exitCode).toBe(0)
  const serverBody = JSON.parse(server.stdout) as {
    local: { ok: boolean }
    server: { id: string; ok: boolean; tools: { toolName: string }[] }
  }
  expect(serverBody).toMatchObject({ local: { ok: true }, server: { id, ok: true } })
  expect(serverBody.server.tools.map((tool) => tool.toolName)).toEqual(["orders_get_order", "orders_create_order"])

  const unpublished = await runCli(factory, dir, ["toolbox", "diff", "orders.yaml", "--json"])
  expect(unpublished.exitCode).toBe(1)
  expect(unpublished.stderr).toContain("no published version")

  const published = await factory.client.toolbox.publish(id, {})
  expect(published.publishedVersion).toBe(2)

  const same = await runCli(factory, dir, ["toolbox", "diff", "orders.yaml", "--json"])
  if (same.exitCode !== 0) throw new Error(`${same.stderr}\n${same.stdout}`)
  expect(same.exitCode).toBe(0)
  expect((JSON.parse(same.stdout) as { differences: unknown[] }).differences).toEqual([])

  const updatedFile = path.join(dir, "orders-updated.yaml")
  await writeYaml(updatedFile, ordersManifest(upstream.url, { description: "Read and update orders." }))
  const changed = await runCli(factory, dir, ["toolbox", "diff", "orders-updated.yaml", "--json"])
  expect(changed.exitCode).toBe(1)
  expect(JSON.parse(changed.stdout)).toMatchObject({
    toolboxID: id,
    publishedVersion: 2,
    differences: [{ kind: "changed", path: ["description"], before: "Read orders.", after: "Read and update orders." }],
  })

  const update = await runCli(factory, dir, ["toolbox", "push", "orders-updated.yaml", "--json"])
  expect(update.exitCode).toBe(0)
  expect(JSON.parse(update.stdout)).toMatchObject({
    created: false,
    detail: { id, draftVersion: 3, publishedVersion: 2, spec: { description: "Read and update orders." } },
  })

  const submitted = await runCli(factory, dir, [
    "toolbox",
    "push",
    "orders-updated.yaml",
    "--submit",
    "--note",
    "Please review",
    "--json",
  ])
  expect(submitted.exitCode).toBe(0)
  expect(JSON.parse(submitted.stdout)).toMatchObject({
    created: false,
    detail: { id, draftVersion: 3 },
    submitted: { toolboxID: id, version: 3, state: "pending", note: "Please review" },
  })

  const stale = await runCli(factory, dir, [
    "toolbox",
    "push",
    "orders-updated.yaml",
    "--id",
    id,
    "--expected-draft-version",
    "1",
    "--json",
  ])
  expect(stale.exitCode).toBe(1)
  expect(stale.stderr).toContain("Draft is at version 3; expected 1")

  const publishedFile = path.join(dir, "published.json")
  const pulled = await runCli(factory, dir, [
    "toolbox",
    "pull",
    id,
    "--version",
    "2",
    "--format",
    "json",
    "--out",
    "published.json",
  ])
  expect(pulled.exitCode).toBe(0)
  const publishedManifest = JSON.parse(await Bun.file(publishedFile).text()) as {
    name: string
    description: string
    version: string
  }
  expect(publishedManifest).toMatchObject({ name: "orders", description: "Read orders.", version: "2" })

  const draft = await runCli(factory, dir, ["toolbox", "pull", "orders", "--out", "draft.json"])
  expect(draft.exitCode).toBe(0)
  expect(JSON.parse(await Bun.file(path.join(dir, "draft.json")).text())).toMatchObject({
    name: "orders",
    description: "Read and update orders.",
    version: "3",
  })

  const yamlPull = await runCli(factory, dir, ["toolbox", "pull", id])
  expect(yamlPull.exitCode).toBe(0)
  expect(Bun.YAML.parse(yamlPull.stdout)).toMatchObject({ name: "orders", version: "3" })

  const testsFile = path.join(dir, "orders-test.yaml")
  await writeYaml(
    testsFile,
    ordersManifest(upstream.url, {
      tests: [
        { operation: "get_order", arguments: { id: "42" }, expect: { status: "2xx" } },
        { operation: "create_order", arguments: { title: "New" }, expect: { status: "2xx" } },
      ],
    }),
  )
  const refusedPush = await runCli(factory, dir, ["toolbox", "push", "orders-test.yaml", "--json"])
  expect(refusedPush.exitCode).toBe(1)
  expect(JSON.parse(refusedPush.stdout)).toMatchObject({
    errors: [{ path: ["tests"], message: expect.stringContaining("not stored") }],
  })

  const tested = await runCli(factory, dir, ["toolbox", "test", "orders-test.yaml", "--id", id, "--json"])
  if (tested.exitCode !== 0) throw new Error(`${tested.stderr}\n${tested.stdout}`)
  const testedBody = JSON.parse(tested.stdout) as {
    passed: boolean
    results: { operation: string; passed: boolean; skipped: boolean }[]
  }
  expect(testedBody.passed).toBe(true)
  expect(testedBody.results).toMatchObject([
    { operation: "get_order", passed: true, skipped: false },
    { operation: "create_order", passed: true, skipped: true },
  ])
  expect(upstream.seen).toContainEqual({ method: "GET", path: "/orders/42" })
  expect(upstream.seen.some((entry) => entry.method === "POST")).toBe(false)

  const failingFile = path.join(dir, "orders-failing.yaml")
  await writeYaml(
    failingFile,
    ordersManifest(upstream.url, {
      tests: [{ operation: "get_order", arguments: { id: "missing" }, expect: { status: "2xx" } }],
    }),
  )
  const failed = await runCli(factory, dir, ["toolbox", "test", "orders-failing.yaml", "--id", id, "--json"])
  expect(failed.exitCode).toBe(1)
  expect(JSON.parse(failed.stdout)).toMatchObject({
    passed: false,
    results: [{ operation: "get_order", passed: false, message: expect.stringContaining("got 404") }],
  })

  const viaToken = await runCli(factory, dir, ["toolbox", "pull", id, "--format", "json"], { credentials: true })
  expect(viaToken.exitCode).toBe(0)
  expect(JSON.parse(viaToken.stdout)).toMatchObject({ name: "orders" })
}, 15000)

test("validate resolves OpenAPI documents next to the manifest", async () => {
  await using factory = await startFactory()
  const dir = factory.directory
  const document = {
    openapi: "3.0.3",
    info: { title: "Orders API", version: "1.0.0" },
    servers: [{ url: "https://api.orders.example.com" }],
    paths: {
      "/orders/{id}": {
        get: {
          operationId: "getOrder",
          summary: "Look up one order.",
          parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "ok" } },
        },
      },
    },
  }
  await Bun.write(path.join(dir, "orders.openapi.json"), JSON.stringify(document))
  const manifest = {
    apiVersion: "xone.dev/toolbox/v1",
    name: "orders",
    prefix: "orders",
    sources: [{ type: "openapi", id: "orders", document: "./orders.openapi.json" }],
  }
  await writeYaml(path.join(dir, "orders.yaml"), manifest)
  const valid = await runCli(factory, dir, ["toolbox", "validate", "orders.yaml"])
  expect(valid.exitCode).toBe(0)

  const pushed = await runCli(factory, dir, ["toolbox", "push", "orders.yaml", "--json"])
  if (pushed.exitCode !== 0) throw new Error(`${pushed.stderr}\n${pushed.stdout}`)
  expect(JSON.parse(pushed.stdout)).toMatchObject({
    created: true,
    detail: {
      spec: {
        name: "orders",
        sources: [
          {
            type: "api",
            id: "orders",
            baseUrl: "https://api.orders.example.com",
            operations: [{ name: "get_order", method: "GET", path: "/orders/{id}" }],
          },
        ],
      },
    },
  })

  await writeYaml(path.join(dir, "missing.yaml"), {
    ...manifest,
    sources: [{ type: "openapi", id: "orders", document: "./missing.json" }],
  })
  const missing = await runCli(factory, dir, ["toolbox", "validate", "missing.yaml"])
  expect(missing.exitCode).toBe(1)
  expect(missing.stderr).toContain("could not be read")

  await Bun.write(path.join(dir, "broken.openapi.json"), "{not json")
  await writeYaml(path.join(dir, "broken.yaml"), {
    ...manifest,
    sources: [{ type: "openapi", id: "orders", document: "./broken.openapi.json" }],
  })
  const broken = await runCli(factory, dir, ["toolbox", "validate", "broken.yaml"])
  expect(broken.exitCode).toBe(1)
  expect(broken.stderr).toContain("not valid JSON")
})
