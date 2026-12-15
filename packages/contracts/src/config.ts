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
  /** Save generated files to private object storage. Off still allows reading existing artifacts. */
  artifactWrites: z.boolean().default(false),
  permission: Permission.Ruleset.default({ "*": "allow", write_file: "ask" }),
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
  /**
   * Registry items (MCP servers) may fill `${env:NAME}` in header values from the server's environment, but only for
   * the names listed here. Empty: none. Never list a name that holds a secret the item's author should not see used.
   */
  registry: z.object({ allowEnv: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).default([]) }).prefault({}),
  /** Runs whose process died, found by an expired lease. */
  recovery: z
    .object({
      /** Continue them from their last checkpoint. Off: close them as `interrupted`. */
      resume: z.boolean().default(true),
      /** A run is closed as `interrupted` once it has been resumed this many times: it may be what crashes the process. */
      maxResumes: z.number().int().nonnegative().default(3),
      /** A process that has not renewed its lease for this long is dead, and its runs are orphans. */
      leaseSeconds: z.number().int().positive().default(30),
    })
    .prefault({}),
  /** How long a run waits for a person before an `ask` counts as rejected. */
  permissionTimeoutSeconds: z.number().int().positive().default(600),
})
export type Info = z.infer<typeof Info>
