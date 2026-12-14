export * as Config from "./config"

import { z } from "zod"

import { Permission } from "./permission"

/** xone.json: behavior settings. Secrets such as the API key stay in the environment. */
export const Info = z.object({
  $schema: z.string().optional(),
  model: z.string().min(1).default("gpt-4.1-mini"),
  /** Step limit for agents that do not set their own. */
  maxSteps: z.number().int().positive().default(10),
  /** The agent that takes tasks when a request names none. The first primary agent when unset. */
  defaultAgent: z.string().min(1).optional(),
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
  /** The only folder file tools may touch, relative to xone.json. */
  workspace: z.string().default("workspace"),
  /** Agents written as markdown files (`<name>.md`), relative to xone.json. Missing folder: none. */
  agentsDir: z.string().default("agents"),
  /** Skills the model reads on demand (`<name>.md` or `<name>/SKILL.md`), relative to xone.json. */
  skillsDir: z.string().default("skills"),
  /** Instruction files (such as `AGENTS.md`) put in front of every agent's prompt, relative to xone.json. */
  instructions: z.array(z.string().min(1)).default([]),
  permission: Permission.Ruleset.default({ "*": "allow", write_file: "ask" }),
  /** How long a run waits for a person before an `ask` counts as rejected. */
  /** MCP servers whose tools join the tool pool, named `<server>_<tool>`. */
  mcp: z
    .record(
      z.string().regex(/^[a-z0-9_-]+$/i),
      z.union([
        z.object({
          command: z.string().min(1),
          args: z.array(z.string()).default([]),
          env: z.record(z.string(), z.string()).optional(),
        }),
        z.object({ url: z.url(), headers: z.record(z.string(), z.string()).optional() }),
      ]),
    )
    .default({}),
  /** Prices per million tokens, keyed by model ID. Used for cost reporting and `maxCostUsd` budgets. */
  pricing: z
    .record(z.string(), z.object({ inputPerMTok: z.number().nonnegative(), outputPerMTok: z.number().nonnegative() }))
    .default({}),
  permissionTimeoutSeconds: z.number().int().positive().default(600),
})
export type Info = z.infer<typeof Info>
