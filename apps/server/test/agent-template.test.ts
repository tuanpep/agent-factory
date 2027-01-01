/** Builders start new drafts from department templates an admin saved, over the real server. */
import { afterEach, expect, test } from "bun:test"

import { builderSetup } from "./lib/builder"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

test("a template starts a new draft with its own ID, owner and record", async () => {
  const ctx = await builderSetup(cleanup)
  const shared = await ctx.toolbox("clock", "get_current_time", "org")
  const source = await ctx.admin.client.agent.createDraft({
    name: "Returns desk",
    description: "Answers returns",
    prompt: "Help with returns.",
    tools: [{ toolbox: shared.id, version: shared.version }],
    permission: { "*": "ask", get_current_time: "allow" },
  })

  const template = await ctx.admin.client.agentTemplate.create({
    agentID: source.id,
    department: "Support",
    name: "Returns",
  })
  await expect(
    ctx.builder.client.agentTemplate.create({ agentID: source.id, department: "Support", name: "Mine" }),
  ).rejects.toThrow()
  expect(await ctx.builder.client.agentTemplate.list()).toEqual([{ ...template, usable: true }])

  await expect(ctx.builder.client.agentTemplate.draft(template.id, { name: "Returns desk" })).rejects.toThrow()
  const draft = await ctx.builder.client.agentTemplate.draft(template.id, { name: "My returns", purpose: "Returns" })
  expect(draft.id).not.toBe(source.id)
  expect(draft).toMatchObject({ prompt: "Help with returns.", permission: { "*": "ask", get_current_time: "allow" } })
  expect(draft.tools).toMatchObject([{ toolbox: shared.id }])
  expect(draft.knowledgeBases ?? []).toEqual([])
  expect(await ctx.builder.client.agent.versions(draft.id)).toEqual([])
  const record = ctx.app.agentRecords.list().find((entry) => entry.agentID === draft.id)
  expect(record).toMatchObject({ ownerID: ctx.builder.account.id, purpose: "Returns" })
  expect((await ctx.admin.client.agent.draft(source.id)).spec.name).toBe("Returns desk")

  await ctx.admin.client.agentTemplate.remove(template.id)
  expect(await ctx.builder.client.agentTemplate.list()).toEqual([])
})

test("a builder without access to a template's toolbox is told so without its name", async () => {
  const ctx = await builderSetup(cleanup)
  const secret = await ctx.toolbox("vault", "read_file", "private")
  const source = await ctx.admin.client.agent.createDraft({
    name: "Archivist",
    prompt: "File things.",
    tools: [{ toolbox: secret.id, version: secret.version, auth: {} }],
  })
  const template = await ctx.admin.client.agentTemplate.create({
    agentID: source.id,
    department: "Legal",
    name: "Archive",
  })

  const listed = await ctx.builder.client.agentTemplate.list()
  expect(listed).toMatchObject([{ id: template.id, usable: false }])
  const refusal = await ctx.builder.client.agentTemplate
    .draft(template.id, { name: "Mine" })
    .catch((cause: unknown) => JSON.stringify(cause, Object.getOwnPropertyNames(cause)))
  expect(refusal).toContain("do not have access")
  for (const hidden of ["vault", secret.id, "read_file"])
    expect(JSON.stringify([listed, refusal])).not.toContain(hidden)
  expect((await ctx.admin.client.agent.list()).map((agent) => agent.name)).not.toContain("Mine")
})
