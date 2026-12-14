import { describe, expect, test } from "bun:test"

import { Tool } from "@xone/agent/tool"

import { Tools } from "../src/tools"
import { rates, tmpProject, weather } from "./lib/project"

async function call(workspaceDir: string, name: string, args: object) {
  const tools = Tool.registry(Tools.all({ workspaceDir, rates, weather }))
  const prepared = tools.prepare(name, JSON.stringify(args))
  if ("error" in prepared) return Tool.failure(prepared.error)
  return tools.execute(prepared, { runID: "run_1", callID: "c1" })
}

describe("expense tools", () => {
  test("Tools.all keeps the same tool names", async () => {
    await using project = await tmpProject()
    const names = Tools.all({ workspaceDir: project.config.workspaceDir, rates, weather }).map((tool) => tool.name)
    expect(names).toEqual([
      "convert_currency",
      "get_weather",
      "list_files",
      "read_file",
      "write_file",
      "get_current_time",
      "save_note",
      "read_notes",
    ])
  })

  test("convert_currency reports the weekend fallback date", async () => {
    await using project = await tmpProject()
    const outcome = await call(project.config.workspaceDir, "convert_currency", {
      amount: 32400,
      from: "jpy",
      to: "USD",
      date: "2026-10-03",
    })
    expect(JSON.parse(outcome.output)).toMatchObject({ converted: 210.6, rateDate: "2026-10-02" })
  })

  test("convert_currency rejects unsupported currencies with a hint", async () => {
    await using project = await tmpProject()
    const outcome = await call(project.config.workspaceDir, "convert_currency", {
      amount: 500000,
      from: "VND",
      to: "USD",
      date: null,
    })
    expect(outcome.output).toContain("Currency 'VND' is not supported")
  })
})
