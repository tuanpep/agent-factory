import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Tool } from "@xone/agent/tool"

/** A temporary workspace folder with a small expenses file. Use with `await using`. */
export async function tmpWorkspace() {
  const workspaceDir = await mkdtemp(path.join(tmpdir(), "xone-tools-"))
  await Bun.write(path.join(workspaceDir, "expenses.csv"), "date,item\n2026-10-03,Hotel\n")
  return { workspaceDir, [Symbol.asyncDispose]: () => rm(workspaceDir, { recursive: true, force: true }) }
}

/** Runs one tool call through the real registry: parse, then execute. */
export async function call(tools: Tool.Info[], name: string, args: object) {
  const registry = Tool.registry(tools)
  const prepared = registry.prepare(name, JSON.stringify(args))
  if ("error" in prepared) return Tool.failure(prepared.error)
  return registry.execute(prepared, { runID: "run_1", callID: "c1", step: 1 })
}
