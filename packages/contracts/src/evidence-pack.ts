export * as EvidencePack from "./evidence-pack"

import { z } from "zod"

import { Registry } from "./registry"

/**
 * The evidence behind one published agent version, built only from stored facts. It carries no time of export, so the
 * same facts give the same file. A fact an older version never had is `NOT_RECORDED`.
 */
export const VERSION = 1
export const NOT_RECORDED = "not recorded"

const missing = z.literal(NOT_RECORDED)
const known = <T extends z.ZodType>(schema: T) => z.union([schema, missing])

export const Person = z.object({ id: z.string(), name: known(z.string()) })
export type Person = z.infer<typeof Person>

export const Decision = z.object({
  by: Person,
  at: z.string(),
  note: known(z.string()),
  /** `change`: a change request, `queue`: the approval queue, `review`: a release review. */
  route: z.string(),
  /** The approver also built the version, which never counts as an approval. */
  builtItToo: z.boolean(),
})
export type Decision = z.infer<typeof Decision>

export const Model = z.object({
  /** Where in the release: `agent`, or the delegation path below it. */
  agent: z.string(),
  /** `main`, `fallback`, `alternative`, `routing`, `judge`, `compaction` or `guardrail`. */
  use: z.string(),
  /** Null: the platform default, which a release cannot name. */
  provider: z.object({ id: z.string(), name: known(z.string()) }).nullable(),
  model: known(z.string()),
  /** Where the provider was stated to process data when the version was published. */
  processingLocation: known(z.string()),
})
export type Model = z.infer<typeof Model>

export const Data = z.object({
  knowledgeBases: z.array(
    z.object({ agent: z.string(), id: z.string(), name: known(z.string()), description: z.string() }),
  ),
  tools: z.array(
    z.object({
      agent: z.string(),
      tool: z.string(),
      source: z.string(),
      toolbox: z.object({ id: z.string(), name: known(z.string()), version: known(z.number()) }).nullable(),
    }),
  ),
  guardrails: z.array(z.object({ agent: z.string(), id: z.string(), name: z.string(), version: z.number() })),
  delegates: z.array(z.object({ agent: z.string(), agentID: z.string(), version: known(z.number()) })),
})
export type Data = z.infer<typeof Data>

export const TestRun = z.object({
  runID: z.string(),
  caseID: z.string(),
  caseName: known(z.string()),
  status: z.string(),
  /** `scripted` checks wiring only; `agent` ran the agent's own model. */
  model: z.string(),
  startedAt: z.string(),
  digest: known(z.string()),
  assertions: z.object({ passed: z.number(), total: z.number() }),
})
export type TestRun = z.infer<typeof TestRun>

export const ReleaseReport = z.object({
  id: z.string(),
  label: z.string(),
  createdAt: z.string(),
  createdBy: Person,
  model: z.string(),
  comparedWith: z.number().nullable(),
  regressions: z.number(),
  missing: z.number(),
  failedCritical: z.number(),
  blockers: z.array(z.string()),
  cases: z.array(z.object({ caseID: z.string(), name: z.string(), critical: z.boolean(), outcome: z.string() })),
})
export type ReleaseReport = z.infer<typeof ReleaseReport>

export const Movement = z.object({
  label: z.string(),
  revision: z.number(),
  at: z.string(),
  by: Person,
  from: z.number().nullable(),
  reportID: z.string().nullable(),
  reason: known(z.string()),
  restored: z.boolean(),
})
export type Movement = z.infer<typeof Movement>

export const Info = z.object({
  format: z.literal(VERSION),
  agent: z.object({ id: z.string(), name: z.string() }),
  version: z.number().int().positive(),
  publishedAt: z.string(),
  contentHash: z.string(),
  releaseDigest: known(z.string()),
  builtBy: z.object({
    publishedBy: Person,
    contributors: known(z.array(Person)),
    /** Some drafts were saved before contributors were recorded. */
    incomplete: z.boolean(),
  }),
  approval: known(Decision),
  rejection: known(Decision),
  /** The agent's owner as recorded now: ownership belongs to the agent, not to one version. */
  owner: known(
    z.object({
      owner: known(Person),
      backupOwner: known(Person),
      teamID: known(z.string()),
      purpose: known(z.string()),
      scope: z.string(),
      riskTier: known(z.string()),
      ownerConfirmedAt: known(z.string()),
    }),
  ),
  models: known(z.array(Model)),
  data: known(Data),
  tests: z.object({
    /** Test runs still stored for this version or its exact release. Old runs of a case are trimmed. */
    runs: known(z.array(TestRun)),
    releaseReports: known(z.array(ReleaseReport)),
  }),
  releases: known(z.array(Movement)),
  changes: z.object({
    changelog: known(z.string()),
    previousVersion: z.number().nullable(),
    fields: z.array(Registry.FieldChange),
  }),
})
export type Info = z.infer<typeof Info>
