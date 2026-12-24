export * as AgentRelease from "./agent-release"

import { z } from "zod"

import { AgentTest } from "./agent-test"
import { Id } from "./id"

const label = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(40)
const version = z.number().int().positive()

/**
 * What a release owner requires before a guarded label of one agent may move. Unset by default: without a policy,
 * labels move as they always have. Nothing here has an invented value.
 */
export const Policy = z.strictObject({
  /** The guarded labels. A guarded `production` also guards any label that is given routing weight. */
  labels: z
    .array(label.refine((value) => value !== "latest", "The latest label is reserved"))
    .min(1)
    .max(20),
  /** Critical test cases: each must exist and pass on the candidate. */
  mandatoryCases: z.array(Id.AgentTest).max(200).default([]),
  /** Unset thresholds are not checked. The increases are fractions of the baseline total: 0.1 allows 10% more. */
  thresholds: z
    .strictObject({
      maxRegressions: z.number().int().nonnegative().optional(),
      maxCostIncrease: z.number().nonnegative().optional(),
      maxLatencyIncrease: z.number().nonnegative().optional(),
    })
    .default({}),
  /** Who may move a guarded label. Empty: any maintainer of the agent. */
  reviewers: z.array(Id.User).max(100).default([]),
  /** Require evidence from this kind of model. Unset accepts either. */
  model: AgentTest.Model.optional(),
})
export type Policy = z.infer<typeof Policy>

export const PolicyInfo = z.object({ policy: Policy.nullable() })
export type PolicyInfo = z.infer<typeof PolicyInfo>

/** What one version did on one case. */
export const Side = z.object({
  runID: Id.AgentTestRun,
  status: AgentTest.RunStatus,
  latencyMs: z.number().nonnegative().optional(),
  tokens: z.number().int().nonnegative().optional(),
  /** Absent when the model has no configured price. */
  cost: z.number().nonnegative().optional(),
  /** Why it did not pass. */
  failures: z.array(z.string()),
})
export type Side = z.infer<typeof Side>

/** `missing` is evidence that could not be produced on a side that needed it. */
export const Outcome = z.enum(["passed", "failed", "regressed", "fixed", "missing"])
export type Outcome = z.infer<typeof Outcome>

export const CaseComparison = z.object({
  caseID: Id.AgentTest,
  /** Empty when a mandatory case no longer exists. */
  name: z.string(),
  critical: z.boolean(),
  /** Hash of the task, assertions, script, dataset and approvals both sides ran. */
  caseHash: z.string().optional(),
  fixtureRevision: z.object({ revision: version, hash: z.string() }).optional(),
  baseline: Side.optional(),
  candidate: Side.optional(),
  outcome: Outcome,
  /** Candidate minus baseline, when both sides recorded it. */
  costDelta: z.number().optional(),
  latencyDeltaMs: z.number().optional(),
})
export type CaseComparison = z.infer<typeof CaseComparison>

/** One published version, named with the digest of its release. */
export const Target = z.object({ version, digest: z.string().optional() })
export type Target = z.infer<typeof Target>

/** A stored comparison of a candidate with what a label pointed to, and the evidence a promotion is checked against. */
export const Report = z.object({
  id: Id.ReleaseReport,
  agentID: Id.Agent,
  label,
  /** Null when the label pointed to nothing. */
  baseline: Target.nullable(),
  candidate: Target,
  /** How often the label had moved: a later movement makes the report stale. */
  revision: z.number().int().nonnegative(),
  model: AgentTest.Model,
  compiler: version,
  /** The policy the evidence was judged by, and its hash. Null when the agent had none. */
  policy: Policy.nullable(),
  policyHash: z.string().nullable(),
  cases: z.array(CaseComparison),
  summary: z.object({
    regressions: z.number().int().nonnegative(),
    missing: z.number().int().nonnegative(),
    failedCritical: z.number().int().nonnegative(),
    costDelta: z.number().optional(),
    latencyDeltaMs: z.number().optional(),
  }),
  /** Why this evidence allows no movement. Empty: it passes. */
  blockers: z.array(z.string()),
  createdBy: z.string(),
  createdAt: z.string(),
})
export type Report = z.infer<typeof Report>

export const CompareInput = z.strictObject({
  version,
  label: label.default("production"),
  model: AgentTest.Model.default("scripted"),
})
export type CompareInput = z.input<typeof CompareInput>

/** One append-only movement of a label. */
export const Movement = z.object({
  agentID: Id.Agent,
  label,
  /** Counts the movements of this label, from 1. */
  revision: version,
  version,
  previousVersion: version.nullable(),
  actor: z.string(),
  reportID: Id.ReleaseReport.optional(),
  reason: z.string().optional(),
  /** This movement put the previous binding back. */
  restored: z.boolean().optional(),
  createdAt: z.string(),
})
export type Movement = z.infer<typeof Movement>
