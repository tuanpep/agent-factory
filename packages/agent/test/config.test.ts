import { expect, test } from "bun:test"

import { Config } from "../src/config"
import { tmpProject } from "./lib/project"

test("finds xone.json walking up and resolves paths from it", async () => {
  await using project = await tmpProject({ maxSteps: 3 })
  const config = await Config.load({ directory: `${project.directory}/workspace`, env: { OPENAI_API_KEY: "sk" } })
  expect(config.directory).toBe(project.directory)
  expect(config.info.maxSteps).toBe(3)
  expect(config.workspaceDir).toBe(`${project.directory}/workspace`)
})

test("MODEL overrides xone.json and blank values count as unset", async () => {
  await using project = await tmpProject({ model: "a" })
  const config = await Config.load({
    directory: project.directory,
    env: { OPENAI_API_KEY: "sk", MODEL: "b", OPENAI_BASE_URL: " " },
  })
  expect(config.model).toBe("b")
  expect(config.baseURL).toBeUndefined()
})

test("explains a missing key and an invalid file", async () => {
  await using project = await tmpProject()
  await expect(Config.load({ directory: project.directory, env: {} })).rejects.toThrow("OPENAI_API_KEY")
  await Bun.write(`${project.directory}/xone.json`, JSON.stringify({ maxSteps: -1 }))
  await expect(Config.load({ directory: project.directory, env: { OPENAI_API_KEY: "sk" } })).rejects.toThrow("maxSteps")
})

test("defaultAgent is optional", async () => {
  await using project = await tmpProject({ defaultAgent: "expense" })
  const config = await Config.load({ directory: project.directory, env: { OPENAI_API_KEY: "sk" } })
  expect(config.info.defaultAgent).toBe("expense")
  await using plain = await tmpProject()
  const other = await Config.load({ directory: plain.directory, env: { OPENAI_API_KEY: "sk" } })
  expect(other.info.defaultAgent).toBeUndefined()
})

test("mcp servers are optional and accept a command or a url", async () => {
  await using plain = await tmpProject()
  expect(plain.config.info.mcp).toEqual({})
  await using project = await tmpProject({
    mcp: { files: { command: "bunx", args: ["server"], env: { A: "b" } }, web: { url: "https://example.com/mcp" } },
  })
  expect(project.config.info.mcp.files).toEqual({ command: "bunx", args: ["server"], env: { A: "b" } })
  expect(project.config.info.mcp.web).toEqual({ url: "https://example.com/mcp" })
})

test("agentsDir, skillsDir and instructions have defaults", async () => {
  await using plain = await tmpProject()
  expect(plain.config.info).toMatchObject({ agentsDir: "agents", skillsDir: "skills", instructions: [] })
  await using project = await tmpProject({ agentsDir: "a", skillsDir: "s", instructions: ["AGENTS.md"] })
  expect(project.config.info).toMatchObject({ agentsDir: "a", skillsDir: "s", instructions: ["AGENTS.md"] })
})
