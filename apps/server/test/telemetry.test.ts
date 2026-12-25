import { expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"
import { Id } from "@xone/contracts/id"
import type { Score } from "@xone/contracts/score"

import { Telemetry } from "../src/telemetry"

interface Payload {
  resourceSpans: {
    resource: { attributes: { key: string; value: Record<string, unknown> }[] }
    scopeSpans: {
      spans: {
        traceId: string
        spanId: string
        parentSpanId?: string
        name: string
        attributes: { key: string; value: Record<string, unknown> }[]
        events?: { name: string; attributes: { key: string; value: Record<string, unknown> }[] }[]
      }[]
    }[]
  }[]
}

function attribute(attributes: { key: string; value: Record<string, unknown> }[], key: string) {
  return attributes.find((entry) => entry.key === key)?.value
}

test("exports a score as a gen_ai.evaluation.result event on the run's trace", async () => {
  const runListeners = new Set<(event: Event.Streamed) => void>()
  const scoreListeners = new Set<(score: Score.Info) => void>()
  const payloads: Payload[] = []
  const fetchMock = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    payloads.push(JSON.parse(String(init?.body)) as Payload)
    return new Response("{}", { status: 200 })
  }) as typeof fetch

  const control = Telemetry.start(
    {
      subscribeAll(listener) {
        runListeners.add(listener)
        return () => runListeners.delete(listener)
      },
    },
    { endpoint: "http://collector.example/v1/traces", fetch: fetchMock },
    {
      scores: {
        subscribe(listener) {
          scoreListeners.add(listener)
          return () => scoreListeners.delete(listener)
        },
      },
    },
  )
  expect(control.enabled).toBe(true)

  const runID = Id.create("run")
  const time = "2026-01-01T00:00:01.000Z"
  const emit = (event: Event.Info) => runListeners.forEach((listener) => listener(event))
  emit({
    runID,
    seq: 1,
    time,
    type: "run.started",
    task: "Say done",
    agent: "assistant",
    model: "scripted",
  })
  emit({
    runID,
    seq: 2,
    time,
    type: "step.finished",
    step: 1,
    text: "Done",
    finishReason: "stop",
    usage: null,
  })
  emit({
    runID,
    seq: 3,
    time,
    type: "run.finished",
    status: "completed",
    answer: "Done",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 1, output: 1, total: 2, cached: 0, cost: 0 },
  })
  await control.flush()
  expect(payloads).toHaveLength(1)
  const root = payloads[0]!.resourceSpans[0]!.scopeSpans[0]!.spans[0]!

  const score: Score.Info = {
    id: Id.create("score"),
    runID,
    agentID: Id.create("agent"),
    agentVersion: 1,
    scorerID: "answer",
    value: 1,
    reason: "Answer contained 'Done'",
    source: "scorer",
    createdAt: "2026-01-01T00:00:02.000Z",
  }
  scoreListeners.forEach((listener) => listener(score))
  await control.flush()
  expect(payloads).toHaveLength(2)
  const evaluation = payloads[1]!.resourceSpans[0]!.scopeSpans[0]!.spans[0]!
  expect(evaluation).toMatchObject({
    traceId: root.traceId,
    parentSpanId: root.spanId,
    name: "gen_ai.evaluation.result",
  })
  expect(attribute(evaluation.attributes, "gen_ai.evaluation.name")).toEqual({ stringValue: "answer" })
  expect(attribute(evaluation.attributes, "gen_ai.evaluation.score.value")).toEqual({ doubleValue: 1 })
  expect(attribute(evaluation.attributes, "gen_ai.evaluation.score.label")).toEqual({ stringValue: "pass" })
  expect(attribute(evaluation.attributes, "gen_ai.evaluation.explanation")).toEqual({
    stringValue: "Answer contained 'Done'",
  })
  expect(evaluation.events).toHaveLength(1)
  expect(evaluation.events![0]!.name).toBe("gen_ai.evaluation.result")
  expect(attribute(evaluation.events![0]!.attributes, "gen_ai.evaluation.name")).toEqual({ stringValue: "answer" })

  await control.close()
  scoreListeners.forEach((listener) => listener({ ...score, id: Id.create("score"), value: 0, source: "user" }))
  await control.flush()
  expect(payloads).toHaveLength(2)
})

test("reports the provider that answered and its cached tokens", async () => {
  const listeners = new Set<(event: Event.Streamed) => void>()
  const payloads: Payload[] = []
  const providers: Record<string, { kind: "anthropic" | "openai-compatible"; baseUrl?: string }> = {
    claude: { kind: "anthropic" },
    openai: { kind: "openai-compatible" },
    azure: { kind: "openai-compatible", baseUrl: "https://example.openai.azure.com/openai/v1" },
    groq: { kind: "openai-compatible", baseUrl: "https://api.groq.com/openai/v1" },
  }
  const control = Telemetry.start(
    {
      subscribeAll(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    },
    {
      endpoint: "http://collector.example/v1/traces",
      fetch: (async (_url: RequestInfo | URL, init?: RequestInit) => {
        payloads.push(JSON.parse(String(init?.body)) as Payload)
        return new Response("{}", { status: 200 })
      }) as typeof fetch,
    },
    { providers: { get: (id) => providers[id] } },
  )

  const runID = Id.create("run")
  const time = "2026-01-01T00:00:01.000Z"
  const emit = (event: Event.Info) => listeners.forEach((listener) => listener(event))
  const usage = { input: 100, output: 5, total: 105, cached: 40, cost: 0 }
  emit({ runID, seq: 1, time, type: "run.started", task: "Say done", agent: "assistant", model: "a-model" })
  ;["claude", "openai", "azure", "groq", undefined].forEach((provider, index) =>
    emit({
      runID,
      seq: index + 2,
      time,
      type: "step.finished",
      step: index + 1,
      text: "Done",
      finishReason: "tool_calls",
      usage: index === 1 ? { ...usage, cached: 0 } : usage,
      ...(provider ? { provider } : {}),
    }),
  )
  emit({
    runID,
    seq: 7,
    time,
    type: "run.finished",
    status: "completed",
    answer: "Done",
    steps: 5,
    toolCalls: 0,
    toolErrors: 0,
    usage,
  })
  await control.close()

  const spans = payloads[0]!.resourceSpans[0]!.scopeSpans[0]!.spans
  const chats = spans.filter((span) => span.name === "chat")
  expect(chats.map((span) => attribute(span.attributes, "gen_ai.provider.name")?.stringValue)).toEqual([
    "anthropic",
    "openai",
    "azure.ai.openai",
    "groq",
    undefined,
  ])
  expect(attribute(chats[0]!.attributes, "gen_ai.usage.input_tokens")).toEqual({ intValue: "100" })
  expect(attribute(chats[0]!.attributes, "gen_ai.usage.cache_read.input_tokens")).toEqual({ intValue: "40" })
  expect(attribute(chats[1]!.attributes, "gen_ai.usage.cache_read.input_tokens")).toBeUndefined()
  expect(attribute(spans[0]!.attributes, "gen_ai.usage.cache_read.input_tokens")).toEqual({ intValue: "40" })
  expect(JSON.parse(String(attribute(chats[0]!.attributes, "gen_ai.output.messages")?.stringValue))).toEqual([
    { role: "assistant", parts: [{ type: "text", content: "Done" }], finish_reason: "tool_call" },
  ])
  expect(JSON.parse(String(attribute(spans[0]!.attributes, "gen_ai.input.messages")?.stringValue))).toEqual([
    { role: "user", parts: [{ type: "text", content: "Say done" }] },
  ])
})
