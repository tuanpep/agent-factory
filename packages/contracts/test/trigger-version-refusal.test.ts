import { describe, expect, test } from "bun:test"

import { Id } from "../src/id"
import { Trigger } from "../src/trigger"

const runAs = Id.create("user")

const cronInput = {
  kind: "cron" as const,
  schedule: "0 9 * * *",
  taskTemplate: "Morning check",
  runAs,
}

const webhookInput = {
  kind: "webhook" as const,
  taskTemplate: "Order {{ order.id }}",
  runAs,
}

describe("Trigger version pins", () => {
  test("rejects a version on cron and webhook trigger input", () => {
    for (const input of [cronInput, webhookInput]) {
      const parsed = Trigger.Input.safeParse({ ...input, version: 2 })
      expect(parsed.success).toBe(false)
      if (!parsed.success) {
        expect(parsed.error.issues.map((issue) => issue.path)).toContainEqual(["version"])
      }
    }
  })
})
