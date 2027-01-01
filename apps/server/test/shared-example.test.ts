/** A person shares a rated answer with an agent's builder, who turns it into a test case. */
import { afterEach, expect, test } from "bun:test"

import { builderSetup } from "./lib/builder"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((stop) => stop()))
})

test("only what the person agreed to share reaches the builder, cleaned, as a draft test that runs", async () => {
  const ctx = await builderSetup(cleanup)
  const agent = await ctx.builder.client.agent.createDraft({ name: "Mine", prompt: "Help." })
  ctx.reply.content = "Done. Write to jane.doe@example.com."
  const { id: runID } = await ctx.builder.client.run.create({ agentID: agent.id, task: "Call me at 415-555-0134" })
  await ctx.builder.client.run.events(runID, { onEvent: () => {} })
  const person = ctx.builder.client

  await expect(person.run.exampleDraft(runID)).rejects.toThrow()
  await person.run.feedback(runID, { rating: "down" })
  await expect(ctx.colleague.client.run.exampleDraft(runID)).rejects.toThrow()

  const preview = await person.run.exampleDraft(runID)
  expect(preview).toEqual({ task: "Call me at ***", answer: "Done. Write to ***.", rating: "down" })
  expect(await person.agentTest.examples(agent.id)).toEqual([])

  const text = { task: preview.task, answer: preview.answer, note: "Ask bob@example.com first" }
  await expect(person.run.shareExample(runID, { ...text, consent: false as never })).rejects.toThrow()
  await expect(ctx.colleague.client.run.shareExample(runID, { ...text, consent: true })).rejects.toThrow()
  expect(await person.agentTest.examples(agent.id)).toEqual([])

  await person.run.shareExample(runID, { ...text, consent: true })
  const [example] = await person.agentTest.examples(agent.id)
  expect(example).toMatchObject({ task: "Call me at ***", note: "Ask *** first", rating: "down" })
  expect(JSON.stringify(example)).not.toContain(runID)
  expect(JSON.stringify(example)).not.toContain(ctx.builder.account.id)
  await expect(ctx.colleague.client.agentTest.examples(agent.id)).rejects.toThrow()

  const saved = await person.agentTest.create(agent.id, { ...example!.draft, script: [{ text: "Done." }] })
  const run = await person.agentTest.run(agent.id, {
    caseID: saved.id,
    candidate: { agent: { draft: true }, overrides: [] },
    model: "scripted",
  })
  expect(run.status).toBe("passed")
  await person.agentTest.removeExample(agent.id, example!.id)
  expect(await person.agentTest.examples(agent.id)).toEqual([])
})
