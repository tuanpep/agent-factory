import { describe, expect, setSystemTime, test } from "bun:test"
import { z } from "zod"

import { Api } from "../src/api"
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
    for (const presentation of [undefined, "not an envelope", { ...future, document: "x".repeat(8193) }]) {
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

describe("Api", () => {
  test("every route lives under /api", () => {
    const all = Object.values(Api.routes).flatMap((group) => Object.values(group))
    expect(all.every((route) => route.path.startsWith("/api/"))).toBe(true)
  })

  test("path fills and encodes parameters", () => {
    expect(Api.path(Api.routes.permission.reply.path, { requestID: "per 1" })).toBe("/api/permissions/per%201/reply")
  })
})

test("Sse.parser joins events split across chunks and skips comments", () => {
  const push = Sse.parser()
  expect(push(Sse.heartbeat + 'id: 1\nevent: e\ndata: {"a"')).toEqual([])
  expect(push(":1}\n\n" + Sse.encode("e", 2, 2))).toEqual(['{"a":1}', "2"])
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
