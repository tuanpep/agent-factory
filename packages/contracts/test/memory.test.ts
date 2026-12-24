import { describe, expect, test } from "bun:test"

import { Api } from "../src/api"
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
    ).toMatchObject({ kind: "fact", status: "active", source: { by: "agent" }, revision: 1, pinned: false })
    expect(Memory.Info.parse({ ...info, pinned: true }).pinned).toBe(true)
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

describe("procedural memory contracts", () => {
  test("extraction defaults procedural to personal with threshold 2", () => {
    expect(Memory.Extraction.parse({})).toMatchObject({
      enabled: false,
      consolidate: true,
      procedural: "personal",
      proceduralThreshold: 2,
    })
    expect(Memory.DEFAULT_EXTRACTION.procedural).toBe("personal")
    expect(Memory.DEFAULT_PROCEDURAL_THRESHOLD).toBe(2)
    expect(Memory.Extraction.parse({ procedural: "agent", proceduralThreshold: 3 })).toMatchObject({
      procedural: "agent",
      proceduralThreshold: 3,
    })
    expect(Memory.Extraction.safeParse({ procedural: "shared" }).success).toBe(false)
  })

  test("instruction drafts carry evidence runs and stay pending until accepted", () => {
    const agentID = "agt_00000000-0000-7000-8000-000000000001"
    const draft = Memory.InstructionDraft.parse({
      id: "a".repeat(32),
      agentID,
      text: "Always cite sources",
      evidenceRunIDs: ["run_1", "run_2"],
      status: "pending",
      createdAt: "2026-12-20T00:00:00.000Z",
      updatedAt: "2026-12-20T00:01:00.000Z",
    })
    expect(draft).toMatchObject({
      text: "Always cite sources",
      evidenceRunIDs: ["run_1", "run_2"],
      status: "pending",
    })
    expect(Memory.InstructionDraft.safeParse({ ...draft, evidenceRunIDs: [] }).success).toBe(false)
    expect(Memory.InstructionDraftStatus.options).toEqual(["pending", "accepted", "rejected"])
  })
})

describe("shared memory contracts", () => {
  test("shared access defaults to none and names the agent:<id> namespace", () => {
    expect(Memory.Settings.parse({})).toMatchObject({ scope: "user_agent", shared: { access: "none" } })
    expect(Memory.Settings.parse({ shared: { access: "read" } }).shared.access).toBe("read")
    expect(Memory.Settings.safeParse({ shared: { access: "write" } }).success).toBe(false)
    expect(Memory.sharedNamespace("agt_1")).toBe("agent:agt_1")
  })

  test("seed or promote inputs exclude each other and update input carries no source", () => {
    expect(Memory.SharedCreateInput.parse({ text: "Shared fact" })).toMatchObject({ text: "Shared fact" })
    expect(Memory.SharedCreateInput.parse({ memoryID: id })).toMatchObject({ memoryID: id })
    expect(Memory.SharedCreateInput.safeParse({}).success).toBe(false)
    expect(Memory.SharedCreateInput.safeParse({ text: "Fact", memoryID: id }).success).toBe(false)
    expect(Memory.SharedCreateInput.safeParse({ memoryID: id, kind: "fact" }).success).toBe(false)
    expect(Memory.SharedUpdateInput.parse({ text: "Edited", status: "active" })).toEqual({
      text: "Edited",
      status: "active",
    })
    expect(Memory.SharedUpdateInput.parse({ source: { by: "maintainer" } })).toEqual({})
  })

  test("agent shared memory routes are wired under the agent ID", () => {
    expect(Api.routes.agentMemory.list).toMatchObject({ method: "GET", path: "/api/agents/:agentID/memory" })
    expect(Api.routes.agentMemory.create).toMatchObject({ method: "POST", path: "/api/agents/:agentID/memory" })
    expect(Api.routes.agentMemory.update).toMatchObject({
      method: "PATCH",
      path: "/api/agents/:agentID/memory/:memoryID",
    })
    expect(Api.routes.agentMemory.remove).toMatchObject({
      method: "DELETE",
      path: "/api/agents/:agentID/memory/:memoryID",
    })
  })
})

describe("owner memory contracts", () => {
  test("own update requires at least one editable field and ignores source or status", () => {
    expect(Memory.OwnUpdateInput.parse({ text: "Edited", pinned: true, expectedRevision: 1 })).toEqual({
      text: "Edited",
      pinned: true,
      expectedRevision: 1,
    })
    expect(Memory.OwnUpdateInput.safeParse({ expectedRevision: 1 }).success).toBe(false)
    expect(
      Memory.OwnUpdateInput.safeParse({ source: { by: "user" }, status: "active", expectedRevision: 1 }).success,
    ).toBe(false)
    expect(Memory.OwnUpdateInput.parse({ text: "Edited", source: { by: "user" }, expectedRevision: 1 })).toEqual({
      text: "Edited",
      expectedRevision: 1,
    })
    // A change that does not say which revision it saw is rejected.
    expect(Memory.OwnUpdateInput.safeParse({ text: "Edited" }).success).toBe(false)
  })

  test("routes cover edit, versions, purge, export, preferences, stats and user deletion", () => {
    expect(Api.routes.memory.update).toMatchObject({ method: "PATCH", path: "/api/memory/:memoryID" })
    expect(Api.routes.memory.versions).toMatchObject({ method: "GET", path: "/api/memory/:memoryID/versions" })
    expect(Api.routes.memory.remove).toMatchObject({ method: "DELETE", path: "/api/memory/:memoryID" })
    expect(Api.routes.memory.remove.query).toBeDefined()
    expect(Api.routes.memory.export).toMatchObject({ method: "GET", path: "/api/memory/export" })
    expect(Api.routes.memory.preferences).toMatchObject({ method: "GET", path: "/api/memory/preferences" })
    expect(Api.routes.memory.updatePreferences).toMatchObject({ method: "PATCH", path: "/api/memory/preferences" })
    expect(Api.routes.agentMemory.stats).toMatchObject({ method: "GET", path: "/api/agents/:agentID/memory/stats" })
    expect(Api.routes.user.remove).toMatchObject({ method: "DELETE", path: "/api/users/:userID" })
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
