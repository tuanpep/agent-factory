import { expect, test } from "bun:test"

import { Run } from "../src/run"
import { tmpAssistant } from "./lib/project"

const read = { name: "read_file", arguments: { filename: "notes.txt" } }

function options(assistant: Awaited<ReturnType<typeof tmpAssistant>>["assistant"], extra: Partial<Run.Options> = {}) {
  const out: string[] = []
  const questions: string[] = []
  const merged: Run.Options = {
    assistant,
    task: "read the notes",
    json: false,
    yes: false,
    color: false,
    write: (text) => void out.push(text),
    ask: async (question) => {
      questions.push(question)
      return "y"
    },
    ...extra,
  }
  return { merged, text: () => out.join(""), questions }
}

test("a completed run prints its steps, tool calls and answer and exits 0", async () => {
  await using project = await tmpAssistant([{ text: "Reading.", calls: [read] }, { text: "It has two lines." }], {
    "*": "allow",
  })
  const run = options(project.assistant)
  expect(await Run.execute(run.merged)).toBe(0)
  const text = run.text()
  expect(text).toContain("agent expense · model scripted")
  expect(text).toContain("→ read_file(filename=notes.txt)")
  expect(text).toContain("← read_file")
  expect(text).toContain("  first line")
  expect(text).toContain("It has two lines.")
  expect(text).toContain("completed · 2 steps")
  expect(run.questions).toEqual([])
})

test("an ask is put to the person and a yes lets the call run", async () => {
  await using project = await tmpAssistant([{ calls: [read] }, { text: "ok" }], { "*": "ask" })
  const run = options(project.assistant)
  expect(await Run.execute(run.merged)).toBe(0)
  expect(run.questions).toHaveLength(1)
  expect(run.questions[0]).toContain("Allow read_file on notes.txt? [y]es once / [a]lways / [n]o")
  expect(run.text()).toContain("permission once")
})

test("typed feedback rejects the call and reaches the model", async () => {
  await using project = await tmpAssistant([{ calls: [read] }, { text: "understood" }], { "*": "ask" })
  const run = options(project.assistant, { ask: async () => "use another file" })
  expect(await Run.execute(run.merged)).toBe(0)
  expect(run.text()).toContain("permission reject: use another file")
  expect(JSON.stringify(project.requests.at(-1)?.messages)).toContain("use another file")
})

test("--yes approves without asking", async () => {
  await using project = await tmpAssistant([{ calls: [read] }, { text: "ok" }], { "*": "ask" })
  const run = options(project.assistant, { yes: true })
  expect(await Run.execute(run.merged)).toBe(0)
  expect(run.questions).toEqual([])
  expect(run.text()).toContain("permission once")
})

test("--json prints one event per line and rejects asks unless --yes", async () => {
  await using project = await tmpAssistant([{ calls: [read] }, { text: "gave up" }], { "*": "ask" })
  const run = options(project.assistant, { json: true })
  expect(await Run.execute(run.merged)).toBe(0)
  expect(run.questions).toEqual([])
  const events = run
    .text()
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { type: string; reply?: string; seq: number })
  // Live-only events (text deltas) have no seq; the stored ones count from 1 without gaps.
  const stored = events.filter((event) => event.seq !== undefined)
  expect(stored.map((event) => event.seq)).toEqual(stored.map((_, index) => index + 1))
  expect(events.find((event) => event.type === "permission.replied")?.reply).toBe("reject")
  expect(events.at(-1)?.type).toBe("run.finished")
})

test("a run that does not complete exits 1", async () => {
  await using project = await tmpAssistant([{ text: "Reading.", calls: [read] }], { "*": "allow" })
  const run = options(project.assistant)
  // The script has no second reply, so the model fails on step 2.
  expect(await Run.execute(run.merged)).toBe(1)
  expect(run.text()).toContain("failed")
})

test("aborting the signal cancels the run", async () => {
  await using project = await tmpAssistant([{ calls: [read] }, { text: "never" }], { "*": "ask" })
  const controller = new AbortController()
  const run = options(project.assistant, {
    signal: controller.signal,
    ask: () => {
      controller.abort()
      return new Promise<string>(() => {})
    },
  })
  expect(await Run.execute(run.merged)).toBe(1)
  expect(run.text()).toContain("cancelled")
})

test("an unknown agent throws before anything is printed", async () => {
  await using project = await tmpAssistant([])
  const run = options(project.assistant, { agent: "nope" })
  await expect(Run.execute(run.merged)).rejects.toThrow("Unknown agent 'nope'")
  expect(run.text()).toBe("")
})

test("replay prints the stored events of a finished run", async () => {
  await using project = await tmpAssistant([{ text: "Hi." }])
  const run = options(project.assistant)
  await Run.execute(run.merged)
  const runID = project.assistant.engine.store.list(1)[0]!.id
  expect(Run.replay(project.assistant, runID, { json: false, color: false })).toBe(run.text())
  expect(Run.replay(project.assistant, "run_missing", { json: false, color: false })).toBeUndefined()
})

test("answers: y, a, n and feedback", () => {
  expect(Run.parseAnswer("y")).toEqual({ reply: "once" })
  expect(Run.parseAnswer(" Always ")).toEqual({ reply: "always" })
  expect(Run.parseAnswer("n")).toEqual({ reply: "reject" })
  expect(Run.parseAnswer("")).toEqual({ reply: "reject" })
  expect(Run.parseAnswer("try X")).toEqual({ reply: "reject", message: "try X" })
})

test("chat runs each line as a follow-up in one session", async () => {
  await using project = await tmpAssistant([{ text: "first answer" }, { text: "second answer" }])
  const lines = ["hello", "", "and more", "/exit", "never read"]
  const run = options(project.assistant)
  const { task: _task, ...rest } = run.merged
  const code = await Run.chat({ ...rest, next: async () => lines.shift() })
  expect(code).toBe(0)
  expect(run.text()).toContain("first answer")
  expect(run.text()).toContain("second answer")
  const [session] = project.assistant.engine.listSessions()
  const runs = project.assistant.engine.sessionRuns(session!.id)
  expect(runs.map((item) => item.task)).toEqual(["hello", "and more"])
  expect(JSON.stringify(project.requests.at(-1)?.messages)).toContain("first answer")
  expect(lines).toEqual(["never read"])
})
