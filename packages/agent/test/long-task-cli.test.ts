import { expect, test } from "bun:test"

import { Mock } from "./long-task/mock"

/** The by-hand evaluation against a stand-in endpoint, so it still runs when someone spends money on it. */
test("eval:long-task completes every trial against an OpenAI-compatible endpoint", async () => {
  using server = Mock.serve()
  const flags = {
    provider: "openai",
    model: "mock",
    "base-url": `${server.url}v1`,
    trials: "2",
    "max-cost": "5",
    "input-price": "1",
    "output-price": "1",
  }
  const child = Bun.spawn(
    ["bun", "long-task/cli.ts", "--json", ...Object.entries(flags).flatMap(([name, value]) => [`--${name}`, value])],
    { cwd: import.meta.dir, env: { ...process.env, XONE_EVAL_API_KEY: "mock" }, stderr: "inherit" },
  )
  const report = await new Response(child.stdout).json()
  expect(await child.exited).toBe(0)
  expect(report.stoppedAtCostLimit).toBe(false)
  expect(report.spentUsd).toBeGreaterThan(0)
  expect(report.trials).toHaveLength(2)
  for (const trial of report.trials) expect(trial).toMatchObject({ status: "completed", correct: 50 })
})
