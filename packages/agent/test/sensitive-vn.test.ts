import { expect, test } from "bun:test"

import { Guardrail as Contract } from "@xone/contracts/guardrail"

import { Guard } from "../src/guard"
import { Guardrail } from "../src/guardrail"
import cases from "./fixtures/sensitive-vn.json"

const types = Contract.PiiType.options

/** What the detector blanks out of one case, per kind, compared with the label. Invented data only. */
function score() {
  const totals = Object.fromEntries(types.map((type) => [type, { found: 0, missed: 0, wrong: 0 }]))
  for (const { text, expect: labelled } of cases as { text: string; expect: Record<string, string[]> }[]) {
    const hidden = (type: Contract.PiiType, value: string) => {
      const verdict = Guardrail.compile(
        { type: "pii", action: "redact", types: [type], stages: ["input"], onError: "block" },
        { id: type },
      ).check({ stage: "input", content: text, runID: "" }) as Guard.Verdict
      return verdict.action === "redact" && !verdict.content.includes(value)
    }
    for (const type of types) {
      const wanted = labelled[type] ?? []
      for (const value of wanted) {
        const hit = hidden(type, value)
        totals[type]![hit ? "found" : "missed"] += 1
      }
      // A match in a text with no label of that kind is a wrong one; phone is judged only where nothing is labelled.
      const other = Object.keys(labelled).length > 0 && type === "phone"
      if (!wanted.length && !other && Guardrail.piiFound(text, [type]).length) {
        totals[type]!.wrong += 1
      }
    }
  }
  return { totals }
}

test("records what the Vietnam test set finds, misses and wrongly matches", () => {
  // Recorded in docs/security/sensitive-data.md. A change here changes what that page says.
  expect(score().totals).toEqual({
    email: { found: 1, missed: 0, wrong: 0 },
    phone: { found: 2, missed: 0, wrong: 4 },
    card: { found: 0, missed: 0, wrong: 0 },
    iban: { found: 0, missed: 0, wrong: 0 },
    national_id: { found: 14, missed: 3, wrong: 1 },
  })
})

test("every national ID format is found in streamed output split anywhere", () => {
  for (const text of ["CMND: 012345678 end", "id 079185004321 end", "no B1234567 end"]) {
    const guard = Guardrail.compile(
      { type: "pii", action: "redact", types: ["national_id"], stages: ["output"], onError: "block" },
      { id: "ids" },
    )
    for (let at = 1; at < text.length; at += 1) {
      const stream = guard.stream!()
      const out = stream.push(text.slice(0, at)).content + stream.push(text.slice(at)).content + stream.end().content
      expect(out).toContain("***")
      expect(out).not.toMatch(/\d{7}/)
    }
  }
})
