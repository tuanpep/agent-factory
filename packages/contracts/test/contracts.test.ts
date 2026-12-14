import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
import { Config } from "../src/config"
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
})

test("Run.CreateInput rejects an empty task", () => {
  expect(Run.CreateInput.safeParse({ task: "  " }).success).toBe(false)
})

test("Config.Info fills defaults", () => {
  expect(Config.Info.parse({})).toMatchObject({ model: "gpt-4.1-mini", permission: { write_file: "ask" } })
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
  const ids = Array.from({ length: 50 }, () => Identifier.ascending("run"))
  expect([...ids].sort()).toEqual(ids)
})
