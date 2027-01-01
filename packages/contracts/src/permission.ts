export * as Permission from "./permission"

import { z } from "zod"

import { Toolbox } from "./toolbox"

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

/** A connection a call would use, by reference. Never carries a credential. */
export const ConnectionRef = z.object({
  toolboxID: z.string(),
  authSchemeID: z.string(),
  /** Absent when there is no connection to use yet. */
  scope: z.enum(["shared", "personal", "agent"]).optional(),
  /** Owner of a personal connection. */
  ownerID: z.string().optional(),
  connectionID: z.string().optional(),
})
export type ConnectionRef = z.infer<typeof ConnectionRef>

export const Request = z.object({
  id: z.string(),
  runID: z.string(),
  callID: z.string(),
  tool: z.string(),
  /** What the call touches, for example the file names it writes. */
  resources: z.array(z.string()),
  arguments: z.string(),
  /** True once the run has taken in untrusted content. Absent on requests stored before run taint was tracked. */
  tainted: z.boolean().optional(),
  /** What repeating the call would mean. */
  effect: z.enum(["read", "idempotent", "unsafe"]).optional(),
  /** Source identity of the operation and its schema. */
  pin: Toolbox.ToolPin.optional(),
  connections: z.array(ConnectionRef).optional(),
  /** Counts the asks for one call: above 1 when an edit replaced the call that was asked about before. */
  attempt: z.number().int().optional(),
  /** Set when an MCP app asked for the call. Its approval is shown outside the app's frame. */
  origin: z.literal("app").optional(),
})
export type Request = z.infer<typeof Request>

/** `always` allows the same tool for the rest of the run. */
export const Reply = z.enum(["once", "always", "reject"])
export type Reply = z.infer<typeof Reply>

/**
 * New arguments for a call, in place of the ones asked about. An edit that changes the parsed arguments approves
 * nothing: the edited call is checked again and asked about in a new request.
 */
export const Edit = z.object({
  /** JSON arguments string that replaces the original. */
  arguments: z.string(),
})
export type Edit = z.infer<typeof Edit>

/**
 * With `reject`, an optional `message` goes back to the model in place of the plain rejection. With `always`,
 * `remember` keeps the grant beyond this run, as a saved rule for the run's agent. With `once` or `always`, an `edit`
 * that changes the arguments replaces the call and is asked about again, so the reply grants nothing by itself;
 * `permission.replied` records both the original and the edited values.
 */
export const ReplyInput = z.object({
  reply: Reply,
  message: z.string().trim().min(1).max(2000).optional(),
  remember: z.boolean().optional(),
  edit: Edit.optional(),
})
export type ReplyInput = z.infer<typeof ReplyInput>

/** A question from the built-in `ask_user` tool waiting for an answer. */
export const Question = z.object({
  id: z.string(),
  runID: z.string(),
  callID: z.string(),
  question: z.string(),
  choices: z.array(z.string()).optional(),
})
export type Question = z.infer<typeof Question>

/** The answer to a question, or a timeout with no answer. */
export const Answer = z.object({
  requestID: z.string(),
  callID: z.string(),
  answer: z.string().nullable(),
  timedOut: z.boolean(),
  /** True when the run is unattended and could not wait for a person. */
  unattended: z.boolean().optional(),
})
export type Answer = z.infer<typeof Answer>

/**
 * The body of `POST /api/runs/:runID/input`: an answer to a pending question, or a follow-up message queued for
 * the run to append before its next step.
 */
export const Input = z.union([
  z.object({
    requestID: z.string().min(1),
    answer: z.string().trim().min(1).max(4000),
  }),
  z.object({
    message: z.string().trim().min(1, "Write a message").max(4000),
  }),
])
export type Input = z.infer<typeof Input>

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
