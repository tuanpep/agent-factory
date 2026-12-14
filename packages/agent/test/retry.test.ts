import { describe, expect, test } from "bun:test"

import { Model } from "../src/model"
import { RetryModel } from "../src/model/retry"
import { ScriptedModel } from "../src/model/scripted"

const user: Model.Message[] = [{ role: "user", content: "hi" }]

function setup(script: ScriptedModel.Reply[], attempts = 3) {
  const delays: number[] = []
  const scripted = ScriptedModel.create(script)
  const model = RetryModel.wrap(scripted.model, {
    attempts,
    baseMs: 100,
    maxMs: 1000,
    random: () => 0.5,
    sleep: async (ms) => {
      delays.push(ms)
    },
  })
  return { model, delays, requests: scripted.requests }
}

describe("RetryModel", () => {
  test("retries, reports each retry, then succeeds", async () => {
    const { model, delays, requests } = setup([
      { error: new Model.Error("rate_limit", "slow down", 429) },
      { error: new Model.Error("network", "offline") },
      { text: "ok" },
    ])
    const retries: Model.Retry[] = []
    const response = await model.generate({ messages: user, onRetry: (retry) => retries.push(retry) })
    expect(response.message.content).toBe("ok")
    expect(requests).toHaveLength(3)
    expect(delays).toEqual([100, 200])
    expect(retries).toEqual([
      { attempt: 1, delayMs: 100, reason: "rate_limit", message: "slow down" },
      { attempt: 2, delayMs: 200, reason: "network", message: "offline" },
    ])
  })

  test("keeps the id and caps the delay at maxMs", async () => {
    const { model, delays } = setup(
      [
        { error: new Model.Error("provider", "boom", 503) },
        { error: new Model.Error("provider", "boom", 503) },
        { error: new Model.Error("provider", "boom", 503) },
        { error: new Model.Error("provider", "boom", 503) },
        { text: "ok" },
      ],
      4,
    )
    expect(model.id).toBe("scripted")
    await model.generate({ messages: user })
    expect(delays).toEqual([100, 200, 400, 800])
  })

  test("honors retryAfterMs, capped at maxMs", async () => {
    const { model, delays } = setup([
      { error: new Model.Error("rate_limit", "wait", 429, 750) },
      { error: new Model.Error("rate_limit", "wait", 429, 60_000) },
      { text: "ok" },
    ])
    await model.generate({ messages: user })
    expect(delays).toEqual([750, 1000])
  })

  test("gives up after the attempts and rethrows the last error unchanged", async () => {
    const last = new Model.Error("rate_limit", "still limited", 429)
    const { model, delays, requests } = setup(
      [{ error: new Model.Error("rate_limit", "first", 429) }, { error: last }, { text: "never" }],
      1,
    )
    const error = await model.generate({ messages: user }).catch((cause: unknown) => cause)
    expect(error).toBe(last)
    expect(delays).toHaveLength(1)
    expect(requests).toHaveLength(2)
  })

  test("attempts 0 never retries", async () => {
    const { model, requests } = setup([{ error: new Model.Error("network", "offline") }, { text: "ok" }], 0)
    await expect(model.generate({ messages: user })).rejects.toThrow("offline")
    expect(requests).toHaveLength(1)
  })

  test.each([
    new Model.Error("auth", "no", 401),
    new Model.Error("bad_request", "bad", 400),
    new Model.Error("aborted", "stop"),
    new Model.Error("cassette", "mismatch"),
    new Model.Error("provider", "teapot", 418),
  ])("does not retry %p", async (error) => {
    const { model, delays, requests } = setup([{ error }, { text: "ok" }])
    expect(await model.generate({ messages: user }).catch((cause: unknown) => cause)).toBe(error)
    expect(delays).toEqual([])
    expect(requests).toHaveLength(1)
  })

  test("does not retry errors that are not Model.Error", async () => {
    const failure = new TypeError("bug")
    const model = RetryModel.wrap(
      {
        id: "x",
        async generate() {
          throw failure
        },
      },
      { attempts: 3, baseMs: 1, maxMs: 1, sleep: async () => {} },
    )
    expect(await model.generate({ messages: user }).catch((cause: unknown) => cause)).toBe(failure)
  })

  test("aborting during the default sleep stops the retry", async () => {
    const scripted = ScriptedModel.create([{ error: new Model.Error("network", "offline") }, { text: "ok" }])
    const model = RetryModel.wrap(scripted.model, { attempts: 3, baseMs: 60_000, maxMs: 60_000 })
    const controller = new AbortController()
    const started = Date.now()
    const result = model
      .generate({ messages: user, signal: controller.signal, onRetry: () => setTimeout(() => controller.abort(), 5) })
      .catch((cause: unknown) => cause)
    const error = await result
    expect(error).toBeInstanceOf(Model.Error)
    expect((error as Model.Error).reason).toBe("aborted")
    expect(Date.now() - started).toBeLessThan(5000)
    expect(scripted.requests).toHaveLength(1)
  })
})
