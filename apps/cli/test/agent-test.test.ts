import { expect, test } from "bun:test"

import { runCli, startFactory } from "./lib/harness"

interface Report {
  passed: boolean
  summary: { total: number; passed: number; failed: number }
  gate: { label: string; blockers: string[] } | null
  cases: { name: string; status: string; run: Record<string, unknown> }[]
}

const says = (text: string) => ({ text })

test("agent test summarizes trials and conversations and exits non-zero on a failed case", async () => {
  // A case without a script is answered by the platform model: in three trials, two of them answer "yes".
  await using factory = await startFactory([says("yes"), says("no"), says("yes")])
  const agent = await factory.client.agent.create({ name: "clerk", prompt: "Answer." })
  const run = (...args: string[]) => runCli(factory, factory.directory, ["agent", "test", ...args])

  const empty = await run("clerk")
  expect(empty.exitCode).toBe(1)
  expect(empty.stderr).toContain("no saved test cases")

  const repeated = await factory.client.agentTest.create(agent.id, {
    name: "mostly yes",
    task: "go",
    assertions: [{ type: "answer_contains", text: "yes" }],
    trials: 3,
    passRate: 0.5,
  })
  const flaky = await run("clerk")
  expect(flaky.stderr).toBe("")
  expect(flaky.stdout).toContain("PASS mostly yes (2/3 trials passed, pass rate 67%, required 50%)")
  expect(flaky.stdout).toContain("1 passed, 0 failed.")
  expect(flaky.exitCode).toBe(0)
  await factory.client.agentTest.remove(agent.id, repeated.id)

  await factory.client.agentTest.create(agent.id, {
    name: "talks twice",
    task: "hello",
    conversation: { type: "scripted", turns: ["again"] },
    script: [{ text: "yes" }, { text: "yes again" }],
    assertions: [{ type: "answer_contains", text: "yes" }],
  })
  await factory.client.agentTest.create(agent.id, {
    name: "says maybe",
    task: "go",
    script: [{ text: "no" }],
    assertions: [{ type: "answer_contains", text: "maybe" }],
  })
  const mixed = await run("clerk")
  expect(mixed.exitCode).toBe(1)
  expect(mixed.stdout).toContain("PASS talks twice (2 turns, ended script_end)")
  expect(mixed.stdout).toContain("FAIL says maybe\n  - ")
  expect(mixed.stdout).toContain("1 passed, 1 failed.")

  const json = await run(agent.id, "--draft", "--json")
  expect(json.exitCode).toBe(1)
  const report = JSON.parse(json.stdout) as Report
  expect(report).toMatchObject({ passed: false, gate: null, summary: { total: 2, passed: 1, failed: 1 } })
  expect(report.cases.map((entry) => entry.status).sort()).toEqual(["failed", "passed"])
  expect(report.cases.every((entry) => !("manifest" in entry.run))).toBe(true)
  for (const output of [mixed.stdout, json.stdout, json.stderr]) expect(output).not.toContain(factory.token)
}, 60_000)

test("agent test --gate exits non-zero when the release policy blocks passing cases", async () => {
  await using factory = await startFactory()
  const agent = await factory.client.agent.create({ name: "clerk", prompt: "Answer." })
  await factory.client.agentTest.create(agent.id, {
    name: "says yes",
    task: "go",
    script: [{ text: "yes" }],
    assertions: [{ type: "answer_contains", text: "yes" }],
  })
  const run = (...args: string[]) => runCli(factory, factory.directory, ["agent", "test", "clerk", ...args])

  const unguarded = await run("--gate")
  expect(unguarded.exitCode).toBe(1)
  expect(unguarded.stderr).toContain("no release policy")

  await factory.client.agent.setReleasePolicy(agent.id, { labels: ["production"] })
  const met = await run("--gate")
  expect(met.stderr).toBe("")
  expect(met.stdout).toContain("PASS says yes")
  expect(met.stdout).toContain("Gate 'production' met.")
  expect(met.exitCode).toBe(0)

  await factory.client.agent.setReleasePolicy(agent.id, { labels: ["production"], model: "agent" })
  const missed = await run("--gate", "--json")
  expect(missed.exitCode).toBe(1)
  expect(JSON.parse(missed.stdout)).toMatchObject({
    passed: false,
    summary: { passed: 1, failed: 0 },
    gate: { label: "production", blockers: ["The policy requires evidence from the agent model"] },
  })

  const usage = await run("--gate", "--draft")
  expect(usage.exitCode).toBe(2)
}, 60_000)
