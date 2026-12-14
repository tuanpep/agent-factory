export * as Settings from "./settings"

import { z } from "zod"

import { Id } from "./id"
import { Permission } from "./permission"
import { Provider } from "./provider"

/**
 * Platform settings and the policy ceiling: one versioned snapshot. A run reads it once when it starts.
 * Bootstrap values (database, host, port, keys) stay in env, and providers, MCP servers, skills and instructions
 * are their own entities.
 */
export const Info = z.object({
  /** Null until the admin picks one. */
  model: Provider.ModelRef.nullable().default(null),
  /** Step limit for agents that do not set their own. */
  maxSteps: z.number().int().positive().default(10),
  /** The agent that takes tasks when a request names none. Null: the first primary agent. */
  defaultAgent: Id.Agent.nullable().default(null),
  maxTokens: z.number().int().positive().default(2048),
  /** Summarize older steps once the estimated prompt size passes `triggerTokens`. Keeps `keepRecent` messages. */
  compaction: z
    .object({
      triggerTokens: z.number().int().positive().default(24000),
      keepRecent: z.number().int().positive().default(8),
    })
    .prefault({}),
  /** Tool output longer than this is cut in the middle before the model sees it. */
  toolOutputMaxChars: z.number().int().positive().default(16000),
  /** Identical tool-call steps in a row before a nudge; twice this ends the run as `looped`. */
  repeatLimit: z.number().int().positive().default(3),
  /** Retries for rate-limit, network and provider errors, with jittered exponential backoff. */
  retry: z
    .object({
      attempts: z.number().int().nonnegative().default(4),
      baseMs: z.number().int().positive().default(1000),
      maxMs: z.number().int().positive().default(30000),
    })
    .prefault({}),
  /** The default folder file tools may touch, relative to the data folder. Agents may override it. */
  workspace: z.string().default("workspace"),
  /** The policy ceiling: an agent's rules can only make this stricter. */
  permission: Permission.Ruleset.default({ "*": "allow", write_file: "ask" }),
  /** How long a run waits for a person before an `ask` counts as rejected. */
  permissionTimeoutSeconds: z.number().int().positive().default(600),
})
export type Info = z.infer<typeof Info>
