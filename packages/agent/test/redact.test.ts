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
    delta: "before ",
  })
  expect(ephemeral.redact("run_1", { type: "text.delta", step: 1, delta: "cdef after" })).toEqual({
    type: "text.delta",
    step: 1,
    delta: "*** after",
  })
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
    delta: "*** end",
  })
  expect(ephemeral.flush("run_2")).toBeUndefined()
})

test("streaming redaction flushes the held text when the step changes", () => {
  const ephemeral = Redact.ephemeral(() => ["abcdef"])
  expect(ephemeral.redact("run_3", { type: "text.delta", step: 1, delta: "abc" })).toBeUndefined()
  expect(ephemeral.redact("run_3", { type: "text.delta", step: 2, delta: "next" })).toEqual([
    { type: "text.delta", step: 1, delta: "abc" },
    { type: "text.delta", step: 2, delta: "next" },
  ])
  expect(ephemeral.flush("run_3")).toBeUndefined()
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

/** Every way a service may echo `secret`, including inside a longer encoded value at each byte offset. */
function echoes(secret: string) {
  const base64 = (text: string) => Buffer.from(text).toString("base64")
  const base64url = (text: string) => Buffer.from(text).toString("base64url")
  return {
    base64: base64(secret),
    base64url: base64url(secret),
    basic0: base64(`abc${secret}:tail`),
    basic1: base64(`user:ab${secret}:tail`),
    basic2: base64(`user:${secret}`),
    url1: base64url(`u${secret}tail`),
    hex: Buffer.from(secret).toString("hex"),
    HEX: Buffer.from(secret).toString("hex").toUpperCase(),
    json: JSON.stringify({ echoed: secret }),
    lowerEscapes: encodeURIComponent(secret).replace(/%../g, (escape) => escape.toLowerCase()),
  }
}

test("encoded forms of a secret are masked, in one piece and split at every position of a stream", () => {
  for (const secret of ['tok/en+with"quote-7f3a', "plainalphanumeric0123456789"]) {
    const forms = Redact.variants([secret])
    const leaks = (text: string) => forms.some((form) => text.includes(form))
    for (const [name, echo] of Object.entries(echoes(secret))) {
      const masked = Redact.text(`got ${echo} back`, [secret])
      expect({ name, masked: masked.includes("***"), leaked: leaks(masked) }).toEqual({
        name,
        masked: true,
        leaked: false,
      })
      for (let at = 1; at < echo.length; at += 1) {
        const stream = Redact.ephemeral(() => [secret])
        const parts = [echo.slice(0, at), `${echo.slice(at)} back`].flatMap(
          (delta) => stream.redact("run_e", { type: "text.delta", step: 1, delta }) ?? [],
        )
        const text = [...parts, stream.flush("run_e")]
          .map((event) => (event as { delta?: string })?.delta ?? "")
          .join("")
        expect({ name, at, masked: text.includes("***"), leaked: leaks(text) }).toEqual({
          name,
          at,
          masked: true,
          leaked: false,
        })
      }
    }
  }
})

test("a short secret does not make ordinary text look like its encoded form", () => {
  expect(Redact.text("the YWJj and 616263 stay", ["abc"])).toBe("the YWJj and 616263 stay")
})
