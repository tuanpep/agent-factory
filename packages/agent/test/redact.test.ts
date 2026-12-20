import { expect, test } from "bun:test"

import { Redact } from "../src/redact"

test("redacts raw, percent-encoded and form-encoded secret values from text", () => {
  const secret = "tok en/+="
  const encoded = encodeURIComponent(secret)
  const form = new URLSearchParams([["v", secret]]).toString().slice(2)
  const text = `raw=${secret} path=${encoded} query=${form}`
  const redacted = Redact.text(text, [secret])
  expect(redacted).not.toContain(secret)
  expect(redacted).not.toContain(encoded)
  expect(redacted).not.toContain(form)
  expect(redacted).toBe("raw=*** path=*** query=***")
})

test("redacts nested values while keeping object keys intact", () => {
  expect(Redact.value({ "key-s3cr3t": ["a s3cr3t b", { deep: "s3cr3t" }], count: 2 }, ["s3cr3t"])).toEqual({
    "key-s3cr3t": ["a *** b", { deep: "***" }],
    count: 2,
  })
})

test("redacts JSON bodies by value and plain bodies as text", () => {
  const secret = 'quo"te\\slash'
  const body = JSON.stringify({ echo: secret, nested: { value: `x${secret}y` }, list: [secret] })
  expect(JSON.parse(Redact.body(body, [secret]))).toEqual({
    echo: "***",
    nested: { value: "x***y" },
    list: ["***"],
  })
  expect(Redact.body(`token=${secret}`, [secret])).toBe("token=***")
})

test("streaming redaction holds back a secret split across deltas and flushes the tail", () => {
  const secret = "abcdef"
  const ephemeral = Redact.ephemeral(() => [secret])
  expect(ephemeral.redact("run_1", { type: "text.delta", step: 1, delta: "before ab" })).toEqual({
    type: "text.delta",
    step: 1,
    delta: "befo",
  })
  expect(ephemeral.redact("run_1", { type: "text.delta", step: 1, delta: "cdef after" })).toEqual({
    type: "text.delta",
    step: 1,
    delta: "re *** ",
  })
  expect(ephemeral.flush("run_1")).toEqual({ type: "text.delta", step: 1, delta: "after" })
  expect(ephemeral.flush("run_1")).toBeUndefined()
})

test("streaming redaction holds back encoded secret variants across chunks", () => {
  const ephemeral = Redact.ephemeral(() => ["a b"])
  expect(ephemeral.redact("run_2", { type: "text.delta", step: 1, delta: "encoded a%20" })).toEqual({
    type: "text.delta",
    step: 1,
    delta: "encoded ",
  })
  expect(ephemeral.redact("run_2", { type: "text.delta", step: 1, delta: "b end" })).toEqual({
    type: "text.delta",
    step: 1,
    delta: "***",
  })
  expect(ephemeral.flush("run_2")).toEqual({ type: "text.delta", step: 1, delta: " end" })
})

test("streaming redaction flushes the held text when the step changes", () => {
  const ephemeral = Redact.ephemeral(() => ["abcdef"])
  expect(ephemeral.redact("run_3", { type: "text.delta", step: 1, delta: "abc" })).toBeUndefined()
  expect(ephemeral.redact("run_3", { type: "text.delta", step: 2, delta: "next" })).toEqual({
    type: "text.delta",
    step: 1,
    delta: "abc",
  })
  expect(ephemeral.flush("run_3")).toEqual({ type: "text.delta", step: 2, delta: "next" })
})

test("with no known secrets deltas pass straight through", () => {
  const ephemeral = Redact.ephemeral(() => [])
  expect(ephemeral.redact("run_4", { type: "text.delta", step: 1, delta: "plain" })).toEqual({
    type: "text.delta",
    step: 1,
    delta: "plain",
  })
  expect(ephemeral.flush("run_4")).toBeUndefined()
})
