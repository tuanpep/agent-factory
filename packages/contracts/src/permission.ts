export * as Permission from "./permission"

import { z } from "zod"

/** What the policy decides for a tool call. */
export const Action = z.enum(["allow", "ask", "deny"])
export type Action = z.infer<typeof Action>

/**
 * Rules keyed by tool name (`*` for every tool). A value is one action, or actions keyed by
 * resource pattern such as `{ "report*.md": "allow", "*": "ask" }`. The most specific tool key wins;
 * within it, the last matching pattern wins.
 */
export const Ruleset = z.record(z.string(), z.union([Action, z.record(z.string(), Action)]))
export type Ruleset = z.infer<typeof Ruleset>

export const Request = z.object({
  id: z.string(),
  runID: z.string(),
  callID: z.string(),
  tool: z.string(),
  /** What the call touches, for example the file names it writes. */
  resources: z.array(z.string()),
  arguments: z.string(),
})
export type Request = z.infer<typeof Request>

/** `always` allows the same tool for the rest of the run. */
export const Reply = z.enum(["once", "always", "reject"])
export type Reply = z.infer<typeof Reply>

/**
 * With `reject`, an optional `message` goes back to the model in place of the plain rejection. With `always`,
 * `remember` keeps the grant beyond this run, as a saved rule for the run's agent.
 */
export const ReplyInput = z.object({
  reply: Reply,
  message: z.string().trim().min(1).max(2000).optional(),
  remember: z.boolean().optional(),
})
export type ReplyInput = z.infer<typeof ReplyInput>

/**
 * An allow the person asked to keep. It lifts `ask` to `allow` for one tool and one resource pattern (`*` for the
 * whole tool) and never overrides `deny`. `agentID` null applies to every agent.
 */
export const SavedRule = z.object({
  id: z.string(),
  agentID: z.string().nullable(),
  /**
   * The user who saved it: it covers only that user's runs, and only they or an admin may see or forget it. Absent on
   * approvals saved before this was recorded, which cover every user and only admins may manage.
   */
  userID: z.string().optional(),
  tool: z.string(),
  pattern: z.string(),
  action: z.literal("allow"),
  createdAt: z.string(),
})
export type SavedRule = z.infer<typeof SavedRule>
