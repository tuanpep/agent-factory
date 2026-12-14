import { expect, test } from "bun:test"

import { Agent } from "../src/agent"
import { Host } from "../src/host"
import { ScriptedModel } from "../src/model/scripted"
import { Store } from "../src/store"
import { testTools } from "./lib/tools"
import { tmpProject } from "./lib/project"

/** A one-agent product on the two test tools. */
const product = (): Host.Product => ({
  agents: [Agent.define({ name: "main", description: "Main agent", prompt: "Be brief.", tools: "*" })],
  tools: testTools().list,
})

const overrides = (replies: ScriptedModel.Reply[] = []) => {
  const scripted = ScriptedModel.create(replies)
  return { scripted, overrides: { model: scripted.model, store: Store.memory() } }
}

test("load joins file agents, instructions and skills; create stays untouched", async () => {
  await using project = await tmpProject({ instructions: ["AGENTS.md", "missing.md"] })
  await Bun.write(`${project.directory}/AGENTS.md`, "Always answer in USD.")
  await Bun.write(
    `${project.directory}/agents/helper.md`,
    "---\ndescription: Lists files\ntools: list_files\nmode: all\n---\nHelp.",
  )
  await Bun.write(`${project.directory}/skills/csv.md`, "---\ndescription: Read CSVs\n---\nRead everything.")

  const host = await Host.load(project.config, product(), overrides().overrides)
  expect(host.engine.summaries().map((agent) => agent.name)).toEqual(["main", "helper"])
  expect(host.engine.summaries().find((agent) => agent.name === "helper")?.tools).toEqual(["list_files", "read_skill"])

  const plain = Host.create(project.config, product(), overrides().overrides)
  expect(plain.engine.summaries().map((agent) => agent.name)).toEqual(["main"])
  expect(plain.engine.summaries()[0]?.tools).not.toContain("read_skill")
})

test("every agent prompt carries the instructions and the skill catalog", async () => {
  await using project = await tmpProject({ instructions: ["AGENTS.md"] })
  await Bun.write(`${project.directory}/AGENTS.md`, "Always answer in USD.")
  await Bun.write(`${project.directory}/skills/csv.md`, "---\ndescription: Read CSVs\n---\nRead everything.")
  const { scripted, overrides: options } = overrides([{ text: "ok" }])
  const host = await Host.load(project.config, product(), options)
  await host.engine.run({ task: "hi" })
  const system = JSON.stringify(scripted.requests[0])
  expect(system).toContain("# Instructions from AGENTS.md")
  expect(system).toContain("Always answer in USD.")
  expect(system).toContain("- csv: Read CSVs")
})

test("a file agent named like a code agent is an error", async () => {
  await using project = await tmpProject()
  await Bun.write(`${project.directory}/agents/main.md`, "---\ndescription: dup\n---\nHi")
  await expect(Host.load(project.config, product(), overrides().overrides)).rejects.toThrow("defined twice")
})

test("a file agent with an unknown tool fails at startup", async () => {
  await using project = await tmpProject()
  await Bun.write(`${project.directory}/agents/x.md`, "---\ndescription: d\ntools: nope\n---\nHi")
  await expect(Host.load(project.config, product(), overrides().overrides)).rejects.toThrow("nope")
})

test("the configured default agent goes first; an unknown one is an error", async () => {
  await using project = await tmpProject({ defaultAgent: "helper" })
  await Bun.write(`${project.directory}/agents/helper.md`, "---\ndescription: Helps\nmode: all\n---\nHelp.")
  const host = await Host.load(project.config, product(), overrides().overrides)
  expect(host.engine.summaries()[0]?.name).toBe("helper")
  await using other = await tmpProject({ defaultAgent: "nobody" })
  expect(() => Host.create(other.config, product(), overrides().overrides)).toThrow("defaultAgent 'nobody'")
})

test("a second tool with a taken name is skipped, the product's wins", async () => {
  await using project = await tmpProject()
  const [first] = product().tools
  const clash = { ...first!, description: "From an MCP server." }
  const host = Host.create(project.config, product(), { ...overrides().overrides, tools: [clash] })
  expect(host.engine.tools.names()).toEqual(["list_files", "write_file"])
})
