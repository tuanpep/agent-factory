import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Client } from "../src/client"
import { Event } from "../src/event"
import { Id } from "../src/id"
import { Provider } from "../src/provider"
import { Settings } from "../src/settings"
import { TokenUsage } from "../src/token-usage"
import { Usage } from "../src/usage"

const now = "2026-01-01T00:00:00.000Z"
const providerID = "prv_00000000-0000-7000-8000-000000000001"

describe("cost contracts", () => {
  test("TokenUsage carries cached tokens and cost, defaulting old records to zero", () => {
    expect(TokenUsage.empty()).toEqual({ input: 0, output: 0, total: 0, cached: 0, cost: 0 })
    expect(TokenUsage.of({ input: 10, output: 5, total: 15, cached: 4, cost: 0.25 })).toEqual({
      input: 10,
      output: 5,
      total: 15,
      cached: 4,
      cost: 0.25,
    })
    expect(TokenUsage.Info.parse({ input: 1, output: 2, total: 3 })).toEqual({
      input: 1,
      output: 2,
      total: 3,
      cached: 0,
      cost: 0,
    })
    expect(
      TokenUsage.add(
        { input: 1, output: 2, total: 3, cached: 1, cost: 0.1 },
        { input: 4, output: 5, total: 9, cached: 2, cost: 0.2 },
      ),
    ).toEqual({ input: 5, output: 7, total: 12, cached: 3, cost: 0.30000000000000004 })
    expect(
      TokenUsage.subtract(
        { input: 2, output: 4, total: 6, cached: 1, cost: 1.5 },
        { input: 1, output: 2, total: 3, cached: 1, cost: 0.5 },
      ),
    ).toEqual({ input: 1, output: 2, total: 3, cached: 0, cost: 1 })
  })

  test("providers accept optional per-model prices in US dollars per million tokens", () => {
    const input = Provider.CreateInput.parse({
      name: "OpenAI",
      models: ["gpt-4.1-mini"],
      apiKey: "sk-valid-secret",
      pricing: {
        "gpt-4.1-mini": { inputPerMTok: 0.4, outputPerMTok: 1.6, cachedPerMTok: 0.1 },
      },
    })
    expect(input.pricing).toEqual({
      "gpt-4.1-mini": { inputPerMTok: 0.4, outputPerMTok: 1.6, cachedPerMTok: 0.1 },
    })
    expect(
      Provider.CreateInput.safeParse({
        name: "OpenAI",
        models: ["gpt-4.1-mini"],
        apiKey: "sk-valid-secret",
        pricing: { "gpt-4.1-mini": { inputPerMTok: -1, outputPerMTok: 1 } },
      }).success,
    ).toBe(false)
    expect(
      Provider.Info.parse({
        id: providerID,
        name: "OpenAI",
        models: ["gpt-4.1-mini"],
        pricing: { "gpt-4.1-mini": { inputPerMTok: 1, outputPerMTok: 2 } },
        createdAt: now,
        updatedAt: now,
      }).pricing,
    ).toEqual({ "gpt-4.1-mini": { inputPerMTok: 1, outputPerMTok: 2 } })
  })

  test("settings carry per-user and per-agent day/month cost quotas", () => {
    expect(Settings.Info.parse({}).quotas).toEqual({ user: {}, agent: {} })
    expect(
      Settings.Info.parse({
        quotas: { user: { daily: 5, monthly: 50 }, agent: { daily: 2 } },
      }).quotas,
    ).toEqual({ user: { daily: 5, monthly: 50 }, agent: { daily: 2, monthly: undefined } })
    expect(Settings.Info.safeParse({ quotas: { user: { daily: -1 } } }).success).toBe(false)
  })

  test("budget.exceeded accepts tokens, cost and quota limits", () => {
    for (const limit of ["tokens", "cost", "quota"] as const) {
      const parsed = Event.Info.parse({
        runID: "run_a",
        seq: 1,
        time: now,
        type: "budget.exceeded",
        step: 1,
        limit,
        used: 1,
        max: 2,
      })
      if (parsed.type !== "budget.exceeded") throw new Error("Expected budget.exceeded")
      expect(parsed.limit).toBe(limit)
    }
  })

  test("the usage route reports grouped usage", async () => {
    expect(Api.routes.usage.get).toMatchObject({
      method: "GET",
      path: "/api/usage",
      query: Usage.Query,
      response: Usage.Report,
    })
    expect(Usage.Query.parse({})).toEqual({ groupBy: "agent" })
    expect(Usage.Query.safeParse({ groupBy: "other" }).success).toBe(false)

    const requests: string[] = []
    const report = Usage.Report.parse({
      groupBy: "model",
      rows: [
        {
          key: "gpt-4.1-mini",
          runs: 1,
          usage: { input: 10, output: 5, total: 15, cached: 2, cost: 0.5 },
        },
      ],
      totals: { input: 10, output: 5, total: 15, cached: 2, cost: 0.5 },
      generatedAt: now,
    })
    const fetch = (async (input: RequestInfo | URL) => {
      requests.push(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
      return Response.json(report)
    }) as typeof globalThis.fetch
    const client = Client.create({ baseUrl: "http://test.local", fetch })
    expect(await client.usage.get({ groupBy: "model" })).toEqual(report)
    expect(requests).toEqual(["http://test.local/api/usage?groupBy=model"])
  })

  test("provider IDs still use prv", () => {
    expect(
      Id.Provider.safeParse(
        Provider.Info.parse({
          id: providerID,
          name: "P",
          models: ["m"],
          createdAt: now,
          updatedAt: now,
        }).id,
      ).success,
    ).toBe(true)
  })
})
