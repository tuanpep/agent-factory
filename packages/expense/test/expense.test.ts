import { expect, test } from "bun:test"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"

import { Expense } from "../src/expense"
import { rates, tmpProject } from "./lib/project"

// The generic wiring (file agents, instructions, skills, default agent) is tested in @xone/agent's host.test.ts.
test("the expense agent comes first and has every product tool", async () => {
  await using project = await tmpProject()
  await Bun.write(
    `${project.directory}/agents/helper.md`,
    "---\ndescription: Lists files\ntools: list_files\n---\nHelp.",
  )
  const overrides = { model: ScriptedModel.create([]).model, rates, store: Store.memory() }
  const assistant = await Expense.load(project.config, overrides)
  expect(assistant.engine.summaries().map((agent) => agent.name)).toEqual(["expense", "helper"])
  expect(assistant.engine.summaries()[0]?.tools).toEqual(
    expect.arrayContaining(["convert_currency", "get_weather", "list_files", "read_file", "write_file"]),
  )
})

test("a file agent named like the expense agent is an error", async () => {
  await using project = await tmpProject()
  await Bun.write(`${project.directory}/agents/expense.md`, "---\ndescription: dup\n---\nHi")
  const overrides = { model: ScriptedModel.create([]).model, rates, store: Store.memory() }
  await expect(Expense.load(project.config, overrides)).rejects.toThrow("defined twice")
})
