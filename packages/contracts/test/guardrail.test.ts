import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Api } from "../src/api"
import { Event } from "../src/event"
import { Guardrail } from "../src/guardrail"
import { Id } from "../src/id"
import { Registry } from "../src/registry"
import { Run } from "../src/run"
import { Settings } from "../src/settings"

describe("guardrail events and run status", () => {
  const base = { runID: "run_1", seq: 1, time: "2026-12-20T00:00:00.000Z" }
  const event = {
    ...base,
    type: "guardrail.tripped",
    stage: "tool.output",
    guardrailID: "dlp",
    version: 2,
    action: "redact",
    reason: "masked a secret",
    callID: "call_1",
  }

  test("parses a guardrail.tripped event with and without callID", () => {
    expect(Event.Info.parse(event)).toMatchObject(event)
    const { callID: _callID, ...withoutCall } = event
    expect(Event.Info.safeParse(withoutCall).success).toBe(true)
    expect(Event.Info.safeParse({ ...event, stage: "memory.read" }).success).toBe(false)
    expect(Event.Info.safeParse({ ...event, action: "allow" }).success).toBe(false)
    expect(Event.Info.safeParse({ ...event, version: 0 }).success).toBe(false)
  })

  test("Run.Status includes blocked", () => {
    expect(Run.Status.parse("blocked")).toBe("blocked")
  })
})

describe("guardrail contracts", () => {
  test("guardrail IDs use a dedicated prefix", () => {
    expect(Id.prefixes.guardrail).toBe("grd")
    const id = Id.create("guardrail")
    expect(Id.Guardrail.safeParse(id).success).toBe(true)
    expect(Id.Policy.safeParse(id).success).toBe(false)
  })

  test("registry accepts each guardrail spec kind, fills defaults and refuses bad regexes", () => {
    const base = { kind: "guardrail", name: "rules" }
    expect(Registry.Kind.options).toContain("guardrail")
    const pattern = Registry.Input.parse({
      ...base,
      spec: { type: "pattern", action: "redact", words: ["secret"] },
    })
    expect(pattern).toMatchObject({
      kind: "guardrail",
      category: "common",
      spec: {
        type: "pattern",
        action: "redact",
        regex: [],
        words: ["secret"],
        caseSensitive: false,
        stages: Guardrail.STAGES,
        onError: "block",
      },
    })
    const pii = Registry.Input.parse({ ...base, spec: { type: "pii" } })
    expect(pii).toMatchObject({
      spec: {
        type: "pii",
        action: "redact",
        types: Guardrail.PiiType.options,
        stages: Guardrail.STAGES,
      },
    })
    const secrets = Registry.Input.parse({ ...base, spec: { type: "secrets" } })
    expect(secrets).toMatchObject({
      spec: { type: "secrets", action: "redact", formats: Guardrail.SecretFormat.options },
    })
    const schema = Registry.Input.parse({
      ...base,
      spec: { type: "schema", schema: { type: "object", required: ["answer"] } },
    })
    expect(schema).toMatchObject({ spec: { type: "schema", onError: "block" } })
    expect(
      Registry.Input.safeParse({ ...base, spec: { type: "pattern", action: "block", regex: ["("] } }).success,
    ).toBe(false)
    expect(
      Registry.Input.safeParse({ ...base, spec: { type: "pattern", action: "block", regex: [], words: [] } }).success,
    ).toBe(false)
    expect(Registry.Input.safeParse({ ...base, spec: { type: "unknown" } }).success).toBe(false)
  })

  test("stored guardrail items need a guardrail ID", () => {
    const item = {
      kind: "guardrail",
      name: "rules",
      category: "common",
      description: "",
      spec: {
        type: "pattern",
        action: "block",
        regex: ["x"],
        words: [],
        caseSensitive: false,
        stages: ["output"],
        onError: "block",
      },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    }
    expect(Registry.Item.safeParse({ ...item, id: "grd_00000000-0000-7000-8000-000000000001" }).success).toBe(true)
    expect(Registry.Item.safeParse({ ...item, id: "pol_00000000-0000-7000-8000-000000000001" }).success).toBe(false)
  })

  test("settings and agent specs carry guardrail ID lists", () => {
    const id = "grd_00000000-0000-7000-8000-000000000001"
    expect(Settings.Info.parse({ guardrails: [id] }).guardrails).toEqual([id])
    expect(
      AgentSpec.Info.parse({
        id: "agt_00000000-0000-7000-8000-000000000001",
        name: "assistant",
        guardrails: [id],
      }).guardrails,
    ).toEqual([id])
  })

  test("the guardrail test route is wired with its body and result", () => {
    expect(Api.routes.registry.testGuardrail).toMatchObject({
      method: "POST",
      path: "/api/registry/:itemID/guardrail/test",
    })
    expect(Api.routes.registry.testGuardrail.body.parse({ content: "hello" })).toEqual({
      content: "hello",
      stage: "output",
    })
    expect(
      Api.routes.registry.testGuardrail.response.parse({
        action: "redact",
        content: "***",
        findings: [{ stage: "output", guardrailID: "grd_1", version: 1, action: "redact", reason: "masked" }],
      }),
    ).toMatchObject({ action: "redact", content: "***" })
  })
})

describe("classifier and http guardrail contracts", () => {
  const base = { kind: "guardrail", name: "model-based" }
  const provider = "prv_00000000-0000-7000-8000-000000000001"

  test("registry accepts classifier and http specs, filling defaults", () => {
    const classifier = Registry.Input.parse({
      ...base,
      spec: { type: "classifier", provider, rubric: "Reject jailbreaks and denied topics." },
    })
    expect(classifier).toMatchObject({
      spec: {
        type: "classifier",
        provider,
        rubric: "Reject jailbreaks and denied topics.",
        stages: Guardrail.STAGES,
        onError: "block",
      },
    })
    const http = Registry.Input.parse({
      ...base,
      spec: {
        type: "http",
        url: "https://guard.example.test/v1/check?api-version=2026-01-01",
        verdict: { pointer: "/action", block: ["BLOCKED"] },
      },
    })
    expect(http).toMatchObject({
      spec: {
        type: "http",
        url: "https://guard.example.test/v1/check?api-version=2026-01-01",
        request: { template: {}, pointer: "/content" },
        verdict: { pointer: "/action", block: ["BLOCKED"] },
        stages: Guardrail.STAGES,
        onError: "block",
      },
    })
    const withCredential = Registry.Input.parse({
      ...base,
      spec: {
        type: "http",
        url: "https://guard.example.test/check",
        credential: { secret: "GUARDRAIL_TOKEN" },
        request: { template: { userPrompt: "" }, pointer: "/userPrompt" },
        verdict: { pointer: "/blocked", block: [true], reasonPointer: "/reason" },
        onError: "allow",
      },
    })
    expect(withCredential).toMatchObject({
      spec: {
        credential: { secret: "GUARDRAIL_TOKEN", header: "Authorization", prefix: "Bearer " },
        onError: "allow",
      },
    })
  })

  test("refuses invalid provider, URL, pointer, header and verdict values", () => {
    expect(
      Registry.Input.safeParse({
        ...base,
        spec: { type: "classifier", provider: "prv_not-an-id", rubric: "Reject x" },
      }).success,
    ).toBe(false)
    expect(Registry.Input.safeParse({ ...base, spec: { type: "classifier", provider, rubric: "   " } }).success).toBe(
      false,
    )
    for (const url of [
      "ftp://guard.example.test/check",
      "https://user:pass@guard.example.test/check",
      "https://guard.example.test/check#fragment",
      "not a url",
    ]) {
      expect(
        Registry.Input.safeParse({
          ...base,
          spec: { type: "http", url, verdict: { pointer: "/blocked", block: [true] } },
        }).success,
        url,
      ).toBe(false)
    }
    expect(
      Registry.Input.safeParse({
        ...base,
        spec: {
          type: "http",
          url: "https://guard.example.test/check",
          request: { pointer: "content" },
          verdict: { pointer: "/blocked", block: [true] },
        },
      }).success,
    ).toBe(false)
    expect(
      Registry.Input.safeParse({
        ...base,
        spec: {
          type: "http",
          url: "https://guard.example.test/check",
          verdict: { pointer: "/blocked", block: [] },
        },
      }).success,
    ).toBe(false)
    expect(
      Registry.Input.safeParse({
        ...base,
        spec: {
          type: "http",
          url: "https://guard.example.test/check",
          credential: { secret: "GUARDRAIL_TOKEN", header: "bad header" },
          verdict: { pointer: "/blocked", block: [true] },
        },
      }).success,
    ).toBe(false)
    expect(
      Registry.Input.safeParse({
        ...base,
        spec: {
          type: "http",
          url: "https://guard.example.test/check",
          credential: { secret: "not a secret name" },
          verdict: { pointer: "/blocked", block: [true] },
        },
      }).success,
    ).toBe(false)
  })
})
