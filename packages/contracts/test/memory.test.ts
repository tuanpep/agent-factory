import { describe, expect, test } from "bun:test"

import { Event } from "../src/event"
import { Memory } from "../src/memory"

const id = "mem_00000000-0000-7000-8000-000000000001"
const base = { runID: "run_1", seq: 1, time: "2026-12-20T00:00:00.000Z" }

describe("Memory.Info", () => {
  test("carries kind, status, source, revision, topic and expiry", () => {
    const info = Memory.Info.parse({
      id,
      namespace: "user:usr_alice/agent:agt_1",
      text: "Prefers window seats",
      kind: "preference",
      status: "active",
      source: { by: "extractor", runID: "run_1", callID: "c1", userID: "usr_alice" },
      revision: 2,
      topic: "seat",
      expiresAt: "2027-01-01T00:00:00.000Z",
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:01:00.000Z",
    })
    expect(info).toMatchObject({
      kind: "preference",
      status: "active",
      source: { by: "extractor", runID: "run_1", callID: "c1", userID: "usr_alice" },
      revision: 2,
      topic: "seat",
      expiresAt: "2027-01-01T00:00:00.000Z",
    })
    expect(
      Memory.Info.parse({
        id,
        namespace: "user:usr_alice",
        text: "Defaulted",
        createdAt: "2026-12-20T00:00:00.000Z",
        updatedAt: "2026-12-20T00:00:00.000Z",
      }),
    ).toMatchObject({ kind: "fact", status: "active", source: { by: "agent" }, revision: 1 })
  })

  test("rejects unknown kinds, statuses and source actors", () => {
    const info = {
      id,
      namespace: "user:usr_alice",
      text: "Fact",
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:00:00.000Z",
    }
    expect(Memory.Info.safeParse({ ...info, kind: "rumor" }).success).toBe(false)
    expect(Memory.Info.safeParse({ ...info, status: "deleted" }).success).toBe(false)
    expect(Memory.Info.safeParse({ ...info, source: { by: "bot" } }).success).toBe(false)
    expect(Memory.Kind.options).toEqual(["fact", "preference", "episode", "instruction"])
    expect(Memory.Status.options).toEqual(["active", "pending", "invalid"])
  })

  test("redacts credential shapes and known secret values", () => {
    const text = "Use sk-1234567890abcdefgh and password=hunter2 with known-secret and https://user:pass@example.test"
    const redacted = Memory.redact(text, ["known-secret"])
    expect(redacted).not.toContain("sk-1234567890abcdefgh")
    expect(redacted).not.toContain("hunter2")
    expect(redacted).not.toContain("known-secret")
    expect(redacted).not.toContain("pass@")
    expect(redacted).toContain("***")
  })
})

describe("memory events", () => {
  test("memory.saved carries kind/status and memory.updated carries the new revision", () => {
    expect(
      Event.Info.parse({
        ...base,
        type: "memory.saved",
        id,
        namespace: "user:usr_alice",
        text: "Fact",
        kind: "fact",
        status: "active",
      }),
    ).toMatchObject({ type: "memory.saved", kind: "fact", status: "active" })
    expect(
      Event.Info.parse({
        ...base,
        type: "memory.updated",
        id,
        namespace: "user:usr_alice",
        text: "Updated fact",
        kind: "instruction",
        status: "invalid",
        revision: 2,
      }),
    ).toMatchObject({
      type: "memory.updated",
      text: "Updated fact",
      kind: "instruction",
      status: "invalid",
      revision: 2,
    })
  })
})
