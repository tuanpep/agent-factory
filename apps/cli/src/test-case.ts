export * as TestCase from "./test-case"

import type { Toolbox } from "@xone/contracts/toolbox"
import type { ToolboxManifest } from "@xone/contracts/toolbox-manifest"

export interface Outcome {
  passed: boolean
  skipped: boolean
  message: string
}

/** Evaluate one saved manifest test against the server's result. Write and destructive cases are never confirmed. */
export function evaluate(test: ToolboxManifest.Test, result: Toolbox.TestResult): Outcome {
  if (result.confirmationRequired)
    return {
      passed: true,
      skipped: true,
      message: "skipped: write and destructive tests need an explicit confirmation",
    }
  const problems: string[] = []
  const status = statusOf(result)
  const expected = test.expect.status
  if (expected === undefined) {
    if (!result.passed) problems.push(result.error ?? "Operation failed")
  } else if (status === undefined) {
    if (result.passed) {
      if (typeof expected === "string" && expected === "2xx") {
        // Passing tool execution means a 2xx response, so the class assertion holds.
      } else if (typeof expected === "number" && expected >= 200 && expected <= 299) {
        problems.push(
          `Expected exact status ${expected}, but the server test result does not report the exact 2xx code`,
        )
      } else {
        problems.push(`Expected status ${describe(expected)}, but the server test result has no response status`)
      }
    } else {
      problems.push(result.error ?? `Operation failed; expected status ${describe(expected)}`)
    }
  } else if (!matches(status, expected)) {
    problems.push(`Expected status ${describe(expected)}, got ${status}${result.error ? ` (${result.error})` : ""}`)
  }
  if (test.expect.matchesOutputSchema === true)
    problems.push("matchesOutputSchema cannot be checked because this toolbox has no output schema")
  if (problems.length) return { passed: false, skipped: false, message: problems.join("; ") }
  return { passed: true, skipped: false, message: result.passed ? "passed" : "matched expected status" }
}

function statusOf(result: Toolbox.TestResult) {
  const match = /Request failed with status (\d{3})\b/.exec(result.error ?? "")
  return match ? Number(match[1]) : undefined
}

function matches(actual: number, expected: string | number) {
  if (typeof expected === "number") return actual === expected
  return Math.floor(actual / 100) === Number(expected[0])
}

function describe(expected: string | number) {
  return typeof expected === "number" ? String(expected) : expected
}
