export * as RetentionRoutes from "./retention"

import { z } from "zod"

import { Retention } from "../retention"

/**
 * The one retention policy, its legal holds and what they kept. Deleting is two calls: a preview, then applying exactly
 * what it named.
 */
export const retention = {
  get: { method: "GET", path: "/api/retention", response: Retention.Info },
  preview: {
    method: "POST",
    path: "/api/retention/preview",
    body: Retention.PreviewInput,
    response: Retention.Preview,
  },
  apply: { method: "POST", path: "/api/retention/apply", body: Retention.ApplyInput, response: Retention.Applied },
  holds: { method: "GET", path: "/api/retention/holds", response: z.array(Retention.Hold) },
  placeHold: { method: "POST", path: "/api/retention/holds", body: Retention.HoldInput, response: Retention.Hold },
  releaseHold: { method: "DELETE", path: "/api/retention/holds/:holdID", response: Retention.Hold },
  /** What people deleted that this hold kept; only the hold's owner. */
  held: { method: "GET", path: "/api/retention/holds/:holdID/items", response: z.array(Retention.HeldItem) },
  /** The bytes of one file of a held chat; only the hold's owner. */
  heldFile: { method: "GET", path: "/api/retention/holds/:holdID/items/:itemID/files/:fileID" },
  /** The memory rule that applies, to everyone signed in. */
  memoryRule: {
    method: "GET",
    path: "/api/memory-rule",
    query: Retention.MemoryRuleQuery,
    response: Retention.MemoryRule,
  },
} as const
