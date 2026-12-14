import { expect, test } from "bun:test"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"

import { Assistant } from "../src/assistant"
import { rates, tmpProject } from "./lib/project"

const options = (model: ScriptedModel.Reply[]) => {
  const scripted = ScriptedModel.create(model)
  return { scripted, overrides: { model: scripted.model, rates, store: Store.memory() } }
}

test("load joins file agents, instructions and skills; create stays untouched", async () => {
  await using project = await tmpProject({ instructions: ["AGENTS.md", "missing.md"] })
  await Bun.write(`${project.directory}/AGENTS.md`, "Always answer in USD.")
  await Bun.write(
    `${project.directory}/agents/helper.md`,
    "---\ndescription: Lists files\ntools: list_files\nmode: all\n---\nHelp.",
  )
  await Bun.write(`${project.directory}/skills/csv.md`, "---\ndescription: Read CSVs\n---\nRead everything.")

  const { overrides } = options([])
  const assistant = await Assistant.load(project.config, overrides)
  const names = assistant.engine.summaries().map((agent) => agent.name)
  expect(names).toEqual(["expense", "helper"])
  expect(assistant.engine.summaries().find((agent) => agent.name === "helper")?.tools).toEqual([
    "list_files",
    "read_skill",
  ])

  const plain = Assistant.create(project.config, options([]).overrides)
  expect(plain.engine.summaries().map((agent) => agent.name)).toEqual(["expense"])
  expect(plain.engine.summaries()[0]?.tools).not.toContain("read_skill")
})

test("every agent prompt carries the instructions and the skill catalog", async () => {
  await using project = await tmpProject({ instructions: ["AGENTS.md"] })
  await Bun.write(`${project.directory}/AGENTS.md`, "Always answer in USD.")
  await Bun.write(`${project.directory}/skills/csv.md`, "---\ndescription: Read CSVs\n---\nRead everything.")
  const { scripted, overrides } = options([{ text: "ok" }])
  const assistant = await Assistant.load(project.config, overrides)
  await assistant.engine.run({ task: "hi" })
  const system = JSON.stringify(scripted.requests[0])
  expect(system).toContain("# Instructions from AGENTS.md")
  expect(system).toContain("Always answer in USD.")
  expect(system).toContain("- csv: Read CSVs")
})

test("a file agent named like a code agent is an error", async () => {
  await using project = await tmpProject()
  await Bun.write(`${project.directory}/agents/expense.md`, "---\ndescription: dup\n---\nHi")
  await expect(Assistant.load(project.config, options([]).overrides)).rejects.toThrow("defined twice")
})

test("a file agent with an unknown tool fails at startup", async () => {
  await using project = await tmpProject()
  await Bun.write(`${project.directory}/agents/x.md`, "---\ndescription: d\ntools: nope\n---\nHi")
  await expect(Assistant.load(project.config, options([]).overrides)).rejects.toThrow("nope")
})
