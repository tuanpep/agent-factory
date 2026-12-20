import { describe, expect, test } from "bun:test"

import type { Guardrail as Contract } from "@xone/contracts/guardrail"

import { Guard } from "../src/guard"
import { Guardrail } from "../src/guardrail"

const check = async (spec: Contract.Spec, content: string, knownSecrets?: () => readonly string[]) => {
  const guard = Guardrail.compile(spec, { id: "grd_1", version: 2, knownSecrets })
  return Guard.evaluate([guard], { stage: "output", content, runID: "run_1" })
}

describe("deterministic guardrails", () => {
  test("pattern blocks matching regex and words, and redacts matches", async () => {
    const blocked = await check(
      {
        type: "pattern",
        action: "block",
        regex: ["secret-\\d+"],
        words: [],
        caseSensitive: false,
        stages: ["output"],
        onError: "block",
      },
      "say secret-42",
    )
    expect(blocked.action).toBe("block")
    expect(blocked.findings[0]).toMatchObject({ guardrailID: "grd_1", version: 2, action: "block" })

    const redacted = await check(
      {
        type: "pattern",
        action: "redact",
        regex: [],
        words: ["password"],
        caseSensitive: false,
        stages: ["output"],
        onError: "block",
      },
      "My PASSWORD is here",
    )
    expect(redacted.action).toBe("redact")
    expect(redacted.content).toBe("My *** is here")

    const allowed = await check(
      {
        type: "pattern",
        action: "redact",
        regex: ["nope"],
        words: [],
        caseSensitive: false,
        stages: ["output"],
        onError: "block",
      },
      "clean text",
    )
    expect(allowed.action).toBe("allow")
  })

  test("pii detects email, phone, Luhn card, IBAN and national ID, then redacts or masks", async () => {
    const card = "4111 1111 1111 1111"
    const cardDoesNotPassLuhn = "4111 1111 1111 1112"
    const text = `Mail alice@example.com call +1 415 555 2671 card ${card} iban DE89370400440532013000 ssn 123-45-6789`
    const all = {
      type: "pii" as const,
      action: "redact" as const,
      types: ["email", "phone", "card", "iban", "national_id"] as Contract.PiiType[],
      stages: ["output"] as Contract.Stage[],
      onError: "block" as const,
    }
    const redacted = await check(all, text)
    expect(redacted.action).toBe("redact")
    expect(redacted.content).toBe("Mail *** call *** card *** iban *** ssn ***")

    const masked = await check({ ...all, action: "mask" }, "alice@example.com")
    expect(masked.content).toBe("a***@example.com")
    const maskedCard = await check({ ...all, action: "mask" }, card)
    expect(maskedCard.content).toBe("****1111")

    const blocked = await check({ ...all, action: "block" }, "alice@example.com")
    expect(blocked.action).toBe("block")

    const invalid = await check(all, `not a card ${cardDoesNotPassLuhn}`)
    expect(invalid.action).toBe("allow")
    const invalidIban = await check(all, "not an iban DE00370400440532013000")
    expect(invalidIban.action).toBe("allow")
  })

  test("secrets detects key formats and known values, and blocks or redacts", async () => {
    const formats = {
      type: "secrets" as const,
      action: "redact" as const,
      formats: ["sk", "aws", "jwt", "private_key"] as Contract.SecretFormat[],
      stages: ["output"] as Contract.Stage[],
      onError: "block" as const,
    }
    for (const secret of [
      "sk-abcdefghijklmnop",
      "AKIAIOSFODNN7EXAMPLE",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.signature",
      "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAK\n-----END RSA PRIVATE KEY-----",
      "known-secret-value",
    ]) {
      const result = await check(formats, `value ${secret} end`, () => ["known-secret-value"])
      expect(result.action, secret).toBe("redact")
      expect(result.content).not.toContain(secret.split("\n")[0]!)
      expect(result.content).toContain("***")
    }
    const blocked = await check({ ...formats, action: "block" }, "AKIAIOSFODNN7EXAMPLE", () => [])
    expect(blocked.action).toBe("block")
    const clean = await check(formats, "nothing here", () => ["known-secret-value"])
    expect(clean.action).toBe("allow")
  })

  test("schema requires final output to parse as JSON and match the schema", async () => {
    const spec = {
      type: "schema" as const,
      schema: {
        type: "object",
        required: ["answer"],
        additionalProperties: false,
        properties: { answer: { type: "string", minLength: 1 }, count: { type: "integer", minimum: 0 } },
      },
      onError: "block" as const,
    }
    expect((await check(spec, JSON.stringify({ answer: "ok", count: 2 }))).action).toBe("allow")
    const invalid = await check(spec, JSON.stringify({ answer: "", extra: true }))
    expect(invalid.action).toBe("block")
    expect(invalid.findings[0]?.reason).toContain("does not match the JSON Schema")
    const malformed = await check(spec, "not json")
    expect(malformed.action).toBe("block")
    expect(malformed.findings[0]?.reason).toContain("not valid JSON")
  })

  test("redacting guardrails stream deltas with hold-back and report one verdict", () => {
    const secrets = Guardrail.compile(
      {
        type: "secrets",
        action: "redact",
        formats: ["sk", "aws", "jwt", "private_key"],
        stages: ["output"],
        onError: "block",
      },
      { id: "secrets", version: 3, knownSecrets: () => ["abcdef"] },
    )
    const stream = secrets.stream!()
    const first = stream.push("before ab")
    expect(first.content).not.toContain("abc")
    expect(first.verdict).toBeUndefined()
    const second = stream.push("cdef after padding enough chars")
    expect(second.verdict).toMatchObject({ action: "redact" })
    const last = stream.end()
    const text = first.content + second.content + last.content
    expect(text).toBe("before *** after padding enough chars")
    expect(text).not.toContain("abcdef")
    expect(last.verdict).toBeUndefined()

    const pattern = Guardrail.compile(
      {
        type: "pattern",
        action: "redact",
        regex: [],
        words: ["project-x"],
        caseSensitive: false,
        stages: ["output"],
        onError: "block",
      },
      { id: "pattern" },
    )
    const patternStream = pattern.stream!()
    const chunks = [patternStream.push("say project-"), patternStream.push("x now"), patternStream.end()]
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("say *** now")
    expect(chunks.filter((chunk) => chunk.verdict?.action === "redact")).toHaveLength(1)
  })

  test("pattern streaming matches full-answer boundaries and lookaround context across delta splits", () => {
    const streamAll = (spec: Contract.PatternSpec, content: string, splits: number[]) => {
      const guard = Guardrail.compile(spec, { id: "pattern" })
      const stream = guard.stream!()
      let text = ""
      let verdicts = 0
      let offset = 0
      for (const size of splits) {
        const chunk = stream.push(content.slice(offset, offset + size))
        offset += size
        text += chunk.content
        if (chunk.verdict?.action === "redact") verdicts += 1
      }
      const last = stream.end()
      text += last.content
      if (last.verdict?.action === "redact") verdicts += 1
      return { text, verdicts }
    }
    const pattern = (regex: string[], words: string[]): Contract.PatternSpec => ({
      type: "pattern",
      action: "redact",
      regex,
      words,
      caseSensitive: false,
      stages: ["output"],
      onError: "block",
    })

    expect(streamAll(pattern([], ["secret"]), "secretx", [6, 1])).toEqual({ text: "secretx", verdicts: 0 })
    expect(streamAll(pattern([], ["secret"]), "secret x", [6, 2])).toEqual({ text: "*** x", verdicts: 1 })
    expect(streamAll(pattern(["(?<=aaaaaa)secret"], []), "aaaaaasecret!", [6, 6, 1])).toEqual({
      text: "aaaaaa***!",
      verdicts: 1,
    })
    expect(streamAll(pattern(["secret(?!x)"], []), "secretx", [6, 1])).toEqual({ text: "secretx", verdicts: 0 })
    expect(streamAll(pattern(["secret(?!x)"], []), "secret!", [6, 1])).toEqual({ text: "***!", verdicts: 1 })
    expect(Guardrail.compile(pattern(["^secret"], []), { id: "anchored" }).stream).toBeUndefined()
  })

  test("private key streaming holds from BEGIN until the complete END footer arrives", async () => {
    const spec: Contract.SecretsSpec = {
      type: "secrets",
      action: "redact",
      formats: ["private_key"],
      stages: ["output"],
      onError: "block",
    }
    const key = "-----BEGIN RSA PRIVATE KEY-----\nMIIBOgIBAAJBAK\n-----END RSA PRIVATE KEY-----"
    const content = `value ${key} end`
    const full = await check(spec, content)
    expect(full).toMatchObject({ action: "redact", content: "value *** end" })

    const end = key.indexOf("-----END")
    for (const split of [end + 3, end + 8, end + 12, key.length - 1]) {
      const guard = Guardrail.compile(spec, { id: "secrets" })
      const stream = guard.stream!()
      const first = stream.push(`value ${key.slice(0, split)}`)
      expect(first.content, `split ${split}`).not.toContain("MIIBOgIBAAJBAK")
      const second = stream.push(`${key.slice(split)} end`)
      const last = stream.end()
      const text = first.content + second.content + last.content
      expect(text, `split ${split}`).toBe(full.content)
      expect(text, `split ${split}`).not.toContain("MIIBOgIBAAJBAK")
      expect(
        [first.verdict, second.verdict, last.verdict].filter((verdict) => verdict?.action === "redact"),
        `split ${split}`,
      ).toHaveLength(1)
    }
  })

  test("secret format streaming does not redact a key prefix followed by a word character", () => {
    const guard = Guardrail.compile(
      {
        type: "secrets",
        action: "redact",
        formats: ["aws"],
        stages: ["output"],
        onError: "block",
      },
      { id: "secrets" },
    )
    const stream = guard.stream!()
    const chunks = [stream.push("AKIAABCDEFGHIJKLMNOP"), stream.push("X"), stream.end()]
    expect(chunks.map((chunk) => chunk.content).join("")).toBe("AKIAABCDEFGHIJKLMNOPX")
    expect(chunks.filter((chunk) => chunk.verdict)).toHaveLength(0)
  })

  test("schema guardrails only run at output, and unknown failures follow onError", async () => {
    const schema = Guardrail.compile({ type: "schema", schema: { type: "string" }, onError: "block" }, { id: "schema" })
    expect(schema.stages).toEqual(["output"])
    const input = await Guard.evaluate([schema], { stage: "input", content: "{}", runID: "r" })
    expect(input.action).toBe("allow")
  })
})
