#!/usr/bin/env bun
import { createInterface } from "node:readline/promises"

import { Config } from "@xone/agent/config"
import { McpTools } from "@xone/agent/tool/mcp"
import { Expense } from "@xone/expense/expense"

import { Args } from "./args"
import { Printer } from "./printer"
import { Run } from "./run"

const parsed = Args.parse(Bun.argv.slice(2))
if (!parsed.ok) fail(`${parsed.error}\n\n${Args.USAGE}`)
const args = parsed.value
if (args.command === "help") {
  console.log(Args.USAGE)
  process.exit(0)
}

const color = Printer.useColor(process.stdout.isTTY === true, process.env)
const config = await Config.load({ env: process.env }).catch((cause: unknown) =>
  fail(cause instanceof Error ? cause.message : String(cause)),
)

// Only a run needs the MCP servers; the listing commands read the store and the agent registry.
const mcp = args.command === "run" || args.command === "chat" ? await McpTools.connectAll(config.info.mcp) : undefined
const assistant = await Expense.load(config, { tools: mcp?.tools })

const code = await dispatch().catch((cause: unknown) => {
  console.error(cause instanceof Error ? cause.message : cause)
  return 1
})
await mcp?.close()
process.exit(code)

async function dispatch(): Promise<number> {
  if (args.command === "agents") {
    process.stdout.write(
      Printer.table(
        ["NAME", "MODE", "MODEL", "TOOLS", "DESCRIPTION"],
        assistant.engine
          .summaries()
          .map((agent) => [agent.name, agent.mode, agent.model, String(agent.tools.length), agent.description]),
      ),
    )
    return 0
  }
  if (args.command === "runs") {
    process.stdout.write(Printer.runsTable(assistant.engine.store.list(20)))
    return 0
  }
  if (args.command === "events") {
    const text = Run.replay(assistant, args.positional[0]!, { json: args.json, color })
    if (text === undefined) return fail(`No run '${args.positional[0]}'`)
    process.stdout.write(text)
    return 0
  }
  return args.command === "chat" ? chat() : run()
}

/** Ctrl-C cancels the turn that is running, a second one exits. At the chat prompt it exits at once. */
let turn = new AbortController()
let idle = false
process.on("SIGINT", () => {
  if (idle || turn.signal.aborted) process.exit(130)
  console.error("\nCancelling. Press Ctrl-C again to exit.")
  turn.abort()
})

const shared = () => ({
  assistant,
  agent: args.agent,
  json: args.json,
  yes: args.yes,
  color,
  write: (text: string) => void process.stdout.write(text),
  ask,
})

async function run() {
  return Run.execute({ ...shared(), task: args.positional.join(" "), signal: turn.signal })
}

async function chat() {
  return Run.chat({
    ...shared(),
    next: async () => {
      idle = true
      return ask("> ").catch(() => undefined)
    },
    turnSignal: () => {
      idle = false
      turn = new AbortController()
      return turn.signal
    },
  })
}

async function ask(question: string) {
  const lines = createInterface({ input: process.stdin, output: process.stdout })
  lines.on("SIGINT", () => process.emit("SIGINT"))
  return lines.question(question).finally(() => lines.close())
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}
