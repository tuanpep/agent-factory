import { describe, expect, setSystemTime, test } from "bun:test"
import { z } from "zod"

import { Api } from "../src/api"
import { Client } from "../src/client"
import { Event } from "../src/event"
import { Identifier } from "../src/identifier"
import { Run } from "../src/run"
import { Sse } from "../src/sse"

describe("Event.Info", () => {
  const base = { runID: "run_1", seq: 1, time: "2026-12-14T00:00:00.000Z" }

  test("parses a permission.asked event", () => {
    const request = {
      id: "per_1",
      runID: "run_1",
      callID: "c1",
      tool: "write_file",
      resources: ["r.md"],
      arguments: "{}",
    }
    expect(Event.Info.parse({ ...base, type: "permission.asked", request }).type).toBe("permission.asked")
  })

  test("rejects unknown types and a zero seq", () => {
    expect(Event.Info.safeParse({ ...base, type: "run.exploded" }).success).toBe(false)
    expect(Event.Info.safeParse({ ...base, seq: 0, type: "run.failed", message: "x" }).success).toBe(false)
  })

  test("parses model.switched and the answering model on step.finished", () => {
    expect(
      Event.Info.parse({
        ...base,
        type: "model.switched",
        step: 2,
        from: "primary",
        to: "backup",
        reason: "rate_limit",
      }),
    ).toMatchObject({ type: "model.switched", from: "primary", to: "backup" })
    const finished = {
      ...base,
      type: "step.finished",
      step: 2,
      text: null,
      finishReason: null,
      usage: null,
    }
    expect(Event.Info.parse({ ...finished, model: "backup" })).toMatchObject({ type: "step.finished", model: "backup" })
    // Events stored before the field existed still parse.
    expect(Event.Info.parse(finished).type).toBe("step.finished")
  })

  test("retains future presentation versions and keeps text when a visual envelope is invalid", () => {
    const terminal = {
      ...base,
      type: "run.finished",
      status: "completed",
      answer: "Plain fallback",
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
    }
    const future = { format: "openui", library: "future", version: 2, document: "unknown syntax" }
    expect(Event.Info.parse({ ...terminal, presentation: future })).toMatchObject({ presentation: future })
    for (const presentation of [undefined, "not an envelope", { ...future, document: "x".repeat(32_769) }]) {
      const parsed = Event.Info.parse({ ...terminal, presentation })
      if (parsed.type !== "run.finished") throw new Error("Not a terminal event")
      expect(parsed.answer).toBe("Plain fallback")
      expect(parsed.presentation).toBeUndefined()
    }
  })
})

test("Run.CreateInput rejects an empty task", () => {
  expect(Run.CreateInput.safeParse({ task: "  " }).success).toBe(false)
})

test("Run.CreateInput accepts artifact attachments and rejects empty IDs", () => {
  expect(Run.CreateInput.parse({ task: "read", sessionID: "ses_1", attachments: ["art_1", "art_2"] })).toMatchObject({
    attachments: ["art_1", "art_2"],
  })
  expect(Run.CreateInput.safeParse({ task: "read", attachments: [""] }).success).toBe(false)
})

describe("Run.Origin", () => {
  test("requires triggerID on cron/webhook origins and keyID on agent_key origins", () => {
    for (const kind of ["chat", "api", "mcp"] as const) {
      expect(Run.Origin.parse({ kind })).toEqual({ kind })
    }
    for (const kind of ["cron", "webhook"] as const) {
      expect(Run.Origin.parse({ kind, triggerID: "trg_1" })).toEqual({ kind, triggerID: "trg_1" })
      expect(Run.Origin.safeParse({ kind }).success).toBe(false)
    }
    expect(Run.Origin.parse({ kind: "agent_key", keyID: "key_1" })).toEqual({
      kind: "agent_key",
      keyID: "key_1",
    })
    expect(Run.Origin.safeParse({ kind: "agent_key" }).success).toBe(false)
    expect(Run.Origin.safeParse({ kind: "other" }).success).toBe(false)
  })

  test("Run.Info carries an optional origin and rejects malformed values", () => {
    const info = {
      id: "run_1",
      task: "Check the policy",
      agentID: "agt_1",
      agent: "researcher",
      model: "gpt-4.1-mini",
      parentRunID: null,
      sessionID: null,
      status: "completed",
      createdAt: "2026-12-14T00:00:00.000Z",
      finishedAt: "2026-12-14T00:00:01.000Z",
      answer: "Okay",
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 1, output: 1, total: 2 },
    }
    expect(Run.Info.parse(info)).not.toHaveProperty("origin")
    expect(Run.Info.parse({ ...info, origin: { kind: "cron", triggerID: "trg_1" } }).origin).toEqual({
      kind: "cron",
      triggerID: "trg_1",
    })
    expect(Run.Info.safeParse({ ...info, origin: { kind: "webhook" } }).success).toBe(false)
  })
})

describe("Run.PartPin", () => {
  const pin = {
    kind: "skill" as const,
    id: "skl_00000000-0000-7000-8000-000000000001",
    version: 3,
    hash: "sha256:abc",
  }

  test("accepts agent, skill, prompt and policy kinds with an optional label", () => {
    for (const kind of ["agent", "skill", "prompt", "policy"]) {
      expect(Run.PartPin.safeParse({ ...pin, kind }).success).toBe(true)
    }
    expect(Run.PartPin.parse({ ...pin, kind: "policy", label: "production" }).label).toBe("production")
    expect(Run.PartPin.parse(pin)).not.toHaveProperty("label")
    expect(Run.PartPin.safeParse({ ...pin, kind: "mcp" }).success).toBe(false)
    expect(Run.PartPin.safeParse({ ...pin, kind: "skill", version: 0 }).success).toBe(false)
  })

  test("Run.Info carries optional parts next to pins", () => {
    const info = {
      id: "run_1",
      task: "Check the policy",
      agentID: "agt_1",
      agent: "researcher",
      model: "gpt-4.1-mini",
      parentRunID: null,
      sessionID: null,
      status: "completed",
      createdAt: "2026-12-14T00:00:00.000Z",
      finishedAt: "2026-12-14T00:00:01.000Z",
      answer: "Okay",
      steps: 1,
      toolCalls: 0,
      toolErrors: 0,
      usage: { input: 1, output: 1, total: 2 },
    }
    expect(Run.Info.parse(info)).not.toHaveProperty("parts")
    expect(Run.Info.parse({ ...info, parts: [pin] }).parts).toEqual([pin])
    expect(Run.Info.safeParse({ ...info, parts: [{ ...pin, hash: 1 }] }).success).toBe(false)
  })
})

describe("Api", () => {
  test("every route lives under /api, except the sign-in metadata whose paths the RFCs fix", () => {
    const all = Object.values(Api.routes).flatMap((group) => Object.values(group))
    expect(all.map((route) => route.path).filter((path) => !path.startsWith("/api/"))).toEqual([
      "/.well-known/oauth-protected-resource/api/mcp",
      "/.well-known/oauth-protected-resource",
      "/.well-known/oauth-authorization-server",
    ])
  })

  test("path fills and encodes parameters", () => {
    expect(Api.path(Api.routes.permission.reply.path, { requestID: "per 1" })).toBe("/api/permissions/per%201/reply")
  })
})

test("a stored run.finished with no failure, or one this version does not know, still parses", () => {
  const event = {
    runID: "run_1",
    seq: 1,
    time: "2026-12-14T00:00:00.000Z",
    type: "run.finished",
    status: "failed",
    answer: "x",
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
  }
  expect(Event.Info.parse(event)).not.toHaveProperty("failure")
  expect(Event.Info.parse({ ...event, failure: { kind: "later" } })).toMatchObject({ status: "failed" })
  expect(Event.Info.parse({ ...event, failure: { kind: "model" } })).toMatchObject({ failure: { kind: "model" } })
})

test("Sse.parser joins events split across chunks and skips comments", () => {
  const push = Sse.parser()
  expect(push(Sse.heartbeat + 'id: 1\nevent: e\ndata: {"a"')).toEqual([])
  expect(push(":1}\n\n" + Sse.encode("e", 2, 2))).toEqual(['{"a":1}', "2"])
})

test("Client.run.events cancels and unlocks an open stream when its callback throws", async () => {
  const sentinel = new Error("callback failed")
  const event = { runID: "run_1", seq: 1, time: "2026-12-14T00:00:00.000Z", type: "run.failed", message: "x" }
  let canceled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(Sse.encode(Api.STREAM_EVENT, event, event.seq)))
    },
    cancel() {
      canceled = true
      // A slow source must not delay rejection or keep the body locked.
      return new Promise<void>(() => {})
    },
  })
  const response = new Response(body)
  const client = Client.create({ fetch: Object.assign(async () => response, { preconnect: fetch.preconnect }) })

  await expect(
    client.run.events(event.runID, {
      onEvent() {
        throw sentinel
      },
    }),
  ).rejects.toBe(sentinel)
  expect(canceled).toBe(true)
  expect(body.locked).toBe(false)
})

test("identifiers sort by creation order", () => {
  // More than the 4096 the counter holds, so some IDs roll over within a millisecond.
  const ids = Array.from({ length: 20_000 }, () => Identifier.ascending("run"))
  expect([...ids].sort()).toEqual(ids)
  expect(new Set(ids).size).toBe(ids.length)
})

test("identifiers are prefixed UUIDv7 and sort after a clock that steps back", () => {
  const uuid = (id: string) => id.slice("run_".length)
  try {
    // Ahead of the real clock, so IDs made by the other tests do not matter.
    const now = Date.now() + 60_000
    setSystemTime(now)
    const before = Identifier.ascending("run")
    expect(before).toMatch(/^run_/)
    expect(z.uuidv7().safeParse(uuid(before)).success).toBe(true)
    expect(parseInt(uuid(before).replaceAll("-", "").slice(0, 12), 16)).toBe(now)
    setSystemTime(now - 5_000)
    expect(Identifier.ascending("run") > before).toBe(true)
  } finally {
    setSystemTime()
  }
})
