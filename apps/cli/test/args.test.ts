import { expect, test } from "bun:test"

import { Args } from "../src/args"

const value = (argv: string[]) => {
  const result = Args.parse(argv)
  if (!result.ok) throw new Error(result.error)
  return result.value
}

test("no arguments or --help show usage", () => {
  expect(value([]).command).toBe("help")
  expect(value(["--help"]).command).toBe("help")
})

test("run joins flags and the task", () => {
  expect(value(["run", "--agent", "expense", "--json", "-y", "convert", "my", "hotel"])).toEqual({
    command: "run",
    agent: "expense",
    json: true,
    yes: true,
    positional: ["convert", "my", "hotel"],
  })
})

test("flags may come after the task, and --agent=name works", () => {
  const parsed = value(["run", "task", "--agent=helper"])
  expect(parsed.agent).toBe("helper")
  expect(parsed.positional).toEqual(["task"])
})

test("the agent name is not taken as part of the task", () => {
  expect(value(["run", "-a", "helper", "do it"]).positional).toEqual(["do it"])
})

test("errors name the problem", () => {
  expect(Args.parse(["nope"])).toEqual({ ok: false, error: "Unknown command 'nope'" })
  expect(Args.parse(["run"])).toEqual({ ok: false, error: "run needs a task" })
  expect(Args.parse(["run", "--bogus", "x"])).toEqual({ ok: false, error: "Unknown flag '--bogus'" })
  expect(Args.parse(["run", "--agent"])).toEqual({ ok: false, error: "--agent needs an agent name" })
  expect(Args.parse(["events"])).toEqual({ ok: false, error: "events needs one run ID" })
})

test("listing commands need no positional arguments", () => {
  expect(value(["agents"]).command).toBe("agents")
  expect(value(["chat", "-a", "expense"]).agent).toBe("expense")
  expect(value(["runs"]).positional).toEqual([])
  expect(value(["events", "run_1"]).positional).toEqual(["run_1"])
})
