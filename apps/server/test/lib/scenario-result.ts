/**
 * The result of an acceptance scenario: every case is `passed`, `failed` or `not yet available`. A case passes only
 * when every test declared for it has passed; one whose tests did not all run is `not run`.
 */
import { test } from "bun:test"

export * as ScenarioResult from "./scenario-result"

export type Status = "passed" | "failed" | "not yet available" | "not run"

export interface Case {
  title: string
  /** Why it cannot be checked yet. Remove this and declare a test for the case once it can. */
  unavailable?: string
}

/** `variants` are the ways each case is run, such as one per store. */
export function create<ID extends string>(cases: Record<ID, Case>) {
  const tally = new Map<string, { declared: number; passed: number; failed: number }>()
  const counts = (id: ID, variant: string) => {
    const key = `${variant}:${id}`
    const found = tally.get(key) ?? { declared: 0, passed: 0, failed: 0 }
    tally.set(key, found)
    return found
  }

  /** A test of one case. Only its own assertions finishing counts it as passed. */
  function check(id: ID, variant: string, name: string, body: () => Promise<void>) {
    if (cases[id].unavailable) throw new Error(`Case '${id}' is marked unavailable`)
    const count = counts(id, variant)
    count.declared++
    test(
      name,
      () =>
        body().then(
          () => void count.passed++,
          (cause: unknown) => {
            count.failed++
            throw cause
          },
        ),
      30_000,
    )
  }

  function status(id: ID, variant: string): Status {
    if (cases[id].unavailable) return "not yet available"
    const count = counts(id, variant)
    if (count.failed) return "failed"
    return count.declared > 0 && count.passed === count.declared ? "passed" : "not run"
  }

  const result = (variants: readonly string[]) =>
    (Object.keys(cases) as ID[]).map((id) => ({
      case: id,
      ...Object.fromEntries(variants.map((variant) => [variant, status(id, variant)])),
      note: cases[id].unavailable ?? cases[id].title,
    }))

  return { check, result }
}
