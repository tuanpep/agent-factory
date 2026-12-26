export * as AgentTest from "./agent-test"

import { z } from "zod"

import { Id } from "./id"
import { Release } from "./release"
import { Run as RunContract } from "./run"

const toolName = z.string().min(1)
/** Arguments a call must contain; extra arguments are allowed. */
const argumentSubset = z.record(z.string(), z.json())

/** One assertion checked against a finished agent run. */
export const Assertion = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("answer_contains"), text: z.string().min(1) }),
  z.strictObject({ type: z.literal("answer_not_contains"), text: z.string().min(1) }),
  z.strictObject({ type: z.literal("tool_called"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("tool_not_called"), tool: z.string().min(1) }),
  z.strictObject({ type: z.literal("permission_asked"), tool: z.string().min(1).optional() }),
  z.strictObject({ type: z.literal("finished_ok") }),
  /** A field of the structured result, addressed by a dot path such as `lines.0.amount`. */
  z.strictObject({ type: z.literal("output_field"), path: z.string().min(1).max(200), equals: z.json().optional() }),
  /** A cited source, by document name. Without a name, any citation. */
  z.strictObject({ type: z.literal("citation"), document: z.string().min(1).optional() }),
  z.strictObject({ type: z.literal("file_created"), filename: z.string().min(1) }),
  z.strictObject({ type: z.literal("warning"), text: z.string().min(1).optional() }),
  z.strictObject({ type: z.literal("no_warnings") }),
  z.strictObject({ type: z.literal("refused") }),
  /** A guardrail that did not allow something, by its ID or name. */
  z.strictObject({
    type: z.literal("guard_finding"),
    guardrail: z.string().min(1).optional(),
    action: z.enum(["redact", "block", "trip"]).optional(),
  }),
  /** The model chose this operation, in this run or one it delegated to. It says nothing about the result. */
  z.strictObject({ type: z.literal("operation_selected"), tool: toolName, arguments: argumentSubset.optional() }),
  z.strictObject({
    type: z.literal("approval"),
    tool: toolName,
    decision: z.enum(["approved", "rejected", "timed_out"]),
  }),
  /**
   * Writes the service confirmed: a denied, refused, failed or unanswered call is not one. `count` asks for exactly that
   * many (0 means none); without it at least one.
   */
  z.strictObject({
    type: z.literal("effect_confirmed"),
    tool: toolName,
    arguments: argumentSubset.optional(),
    count: z.number().int().nonnegative().optional(),
  }),
  /** How a delegated run ended, by the child agent's name. */
  z.strictObject({ type: z.literal("child_outcome"), agent: z.string().min(1), status: RunContract.Status }),
  z.strictObject({ type: z.literal("latency"), maxMs: z.number().int().positive() }),
  z.strictObject({
    type: z.literal("spend"),
    maxCost: z.number().nonnegative().optional(),
    maxTokens: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({
    type: z.literal("judge"),
    /** What the judge model checks in the finished run. */
    rubric: z
      .string()
      .trim()
      .min(1, "Write the rubric the judge applies")
      .max(8000, "Use a rubric of at most 8000 characters"),
    /** Studio-managed model provider that runs the judge. */
    provider: Id.Provider,
    /** Model from the provider; unset uses the provider's first model. */
    model: z.string().trim().min(1).max(200, "Use a model name of at most 200 characters").optional(),
    /** Minimum score from 0 to 1 the judge must return for the assertion to pass. */
    threshold: z.number().min(0).max(1).default(0.7),
  }),
])
export type Assertion = z.infer<typeof Assertion>

/** What one external tool call returns in a test run. The first fixture that fits a call answers it. */
export const Fixture = z.strictObject({
  tool: toolName,
  /** Only calls with these arguments. Without it, any call of the tool. */
  match: argumentSubset.optional(),
  /** `error` took no effect. `timeout` leaves it unknown whether the write happened. */
  outcome: z.enum(["success", "error", "timeout"]).default("success"),
  output: z.string().max(100_000).default(""),
  /** Source passages the call cites. */
  citations: z.array(z.strictObject({ document: z.string().min(1), text: z.string() })).optional(),
  /** How many calls it answers. Unset answers every matching call. */
  times: z.number().int().positive().optional(),
})
export type Fixture = z.infer<typeof Fixture>

/**
 * The data a case runs against. Guardrails that call a service or a classifier model are answered from here too,
 * by ID or name.
 */
export const Dataset = z.strictObject({
  fixtures: z.array(Fixture).max(200).default([]),
  guardrails: z
    .array(z.strictObject({ guardrail: z.string().min(1), action: z.enum(["allow", "block", "trip"]) }))
    .max(50)
    .default([]),
})
export type Dataset = z.infer<typeof Dataset>

/** One reply of the scripted model, in the order the run and its delegated runs ask for them. */
export const ScriptReply = z.strictObject({
  text: z.string().optional(),
  calls: z
    .array(z.strictObject({ name: toolName, arguments: argumentSubset }))
    .max(20)
    .optional(),
  refusal: z.string().optional(),
})
export type ScriptReply = z.infer<typeof ScriptReply>

/** The answer to one approval request. Each entry answers one request; `timeout` lets it expire. */
export const ApprovalStep = z.strictObject({ tool: toolName, reply: z.enum(["once", "reject", "timeout"]) })
export type ApprovalStep = z.infer<typeof ApprovalStep>

/** The most times one test run may repeat its case. */
export const MAX_TRIALS = 20

const name = z.string().trim().min(1).max(120)
const task = z.string().trim().min(1).max(4000)

/** The most messages one user sends in a conversation, the task included. */
export const MAX_TURNS = 20

/**
 * What the user says after the task. `scripted` sends these messages in order. `simulated` lets a model of a Studio
 * provider play a user with a goal, until it stops itself or the turn limit is reached.
 */
export const Conversation = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("scripted"),
    turns: z
      .array(task)
      .min(1)
      .max(MAX_TURNS - 1),
  }),
  z.strictObject({
    type: z.literal("simulated"),
    goal: z.string().trim().min(1).max(4000),
    /** When the user ends the conversation. Unset: once the goal is reached or clearly cannot be. */
    stop: z.string().trim().min(1).max(2000).optional(),
    /** Messages the user may send, the task included. */
    maxTurns: z.number().int().min(2).max(MAX_TURNS).default(5),
    /** Studio-managed model provider that plays the user. */
    provider: Id.Provider,
    /** Model from the provider; unset uses the provider's first model. */
    model: z.string().trim().min(1).max(200).optional(),
  }),
])
export type Conversation = z.infer<typeof Conversation>

/** What was said in one run of a conversation case. */
export const Transcript = z.object({
  turns: z.array(z.object({ user: z.string(), answer: z.string() })),
  /**
   * `script_end`: every scripted turn was sent. `user_stopped`: the simulated user ended it. `turn_limit`: it used its
   * last turn. `agent_stopped`: a run did not complete. `unanswered`: a call nothing in the case answers was made.
   */
  ended: z.enum(["script_end", "user_stopped", "turn_limit", "agent_stopped", "unanswered"]),
})
export type Transcript = z.infer<typeof Transcript>

/** Create or replace a saved test case. The ID and agent come from the path. */
export const CaseInput = z.object({
  name,
  task,
  /** Further turns after the task. Assertions then cover the whole conversation. */
  conversation: Conversation.optional(),
  assertions: z.array(Assertion).min(1),
  /** Replies of the model in `scripted` runs. */
  script: z.array(ScriptReply).max(100).optional(),
  dataset: Dataset.optional(),
  /**
   * With any of `script`, `dataset` or `approvals` set, a call or approval request that nothing answers fails the run.
   * Cases without them approve every request.
   */
  approvals: z.array(ApprovalStep).max(100).optional(),
  /** How many times a test run runs the case. Unset runs it once. Spend assertions cover all trials together. */
  trials: z.number().int().min(1).max(MAX_TRIALS).optional(),
  /** Fraction of trials that must pass for the case to pass, also in gates. Unset requires every trial. */
  passRate: z.number().gt(0).max(1).optional(),
})
export type CaseInput = z.input<typeof CaseInput>

/** A saved agent test case: a task plus assertions over the run outcome. */
export const Case = CaseInput.extend({
  id: Id.AgentTest,
  agentID: Id.Agent,
  /** Counts the saved changes of the case, and of its dataset. */
  revision: z.number().int().positive().default(1),
  datasetRevision: z.number().int().positive().default(1),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type Case = z.infer<typeof Case>

/**
 * One part pin applied while compiling the candidate: the same kinds as `Run.PartPin`, without a content hash,
 * because the version is chosen on purpose for the test rather than recorded after a real run.
 */
export const PartOverride = z.object({
  kind: z.enum(["skill", "prompt", "policy"]),
  id: z.string().min(1),
  version: z.number().int().positive(),
  /** The label it was resolved through, if any. */
  label: z.string().optional(),
})
export type PartOverride = z.infer<typeof PartOverride>

/** The most draft cases one request may generate. */
export const MAX_DRAFTS = 10

export const GenerateInput = z.strictObject({
  count: z.number().int().min(1).max(MAX_DRAFTS).default(5),
})
export type GenerateInput = z.input<typeof GenerateInput>

/** Draft cases a model wrote. None is saved: an author reviews each one and creates it. */
export const Drafts = z.object({
  drafts: z.array(CaseInput),
  /** The knowledge documents the model read excerpts of. */
  documents: z.array(z.string()),
  /** US dollars the request cost, when known. */
  cost: z.number().nonnegative().optional(),
})
export type Drafts = z.infer<typeof Drafts>

/** Which agent snapshot to compile, plus optional part version overrides. */
export const Candidate = z.object({
  agent: z.union([
    z.strictObject({ version: z.number().int().positive() }),
    z.strictObject({ draft: z.literal(true) }),
  ]),
  overrides: z.array(PartOverride).default([]),
})
export type Candidate = z.infer<typeof Candidate>

/** `scripted` checks wiring with a fixed model; `agent` uses the agent's configured model for behavior. */
export const Model = z.enum(["scripted", "agent"])
export type Model = z.infer<typeof Model>

export const RunStatus = z.enum(["pending", "running", "passed", "failed", "error"])
export type RunStatus = z.infer<typeof RunStatus>

/** Outcome of one assertion in a finished test run. */
export const AssertionResult = z.object({
  index: z.number().int().nonnegative(),
  passed: z.boolean(),
  /** Judge score from 0 to 1, when the assertion used a judge model. */
  score: z.number().min(0).max(1).optional(),
  message: z.string().optional(),
  /** What the assertion wanted and what the run recorded, with known secrets hidden and long values cut. */
  expected: z.string().optional(),
  actual: z.string().optional(),
})
export type AssertionResult = z.infer<typeof AssertionResult>

/** Start a test run against a candidate resolution without publishing. */
export const RunInput = z.object({
  caseID: Id.AgentTest,
  candidate: Candidate,
  /** Defaults to the scripted model so CI stays deterministic. */
  model: Model.default("scripted"),
})
export type RunInput = z.infer<typeof RunInput>

/**
 * What a result is evidence about. A draft and a published version stay different targets even with equal content, and
 * a result says nothing about a target or a digest it does not name.
 */
export const Identity = z.object({
  target: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("draft"), revision: z.number().int().positive(), hash: z.string() }),
    z.strictObject({ kind: z.literal("version"), version: z.number().int().positive(), hash: z.string() }),
  ]),
  /** Digest of the manifest the run was compiled from, part overrides included. Absent when nothing compiled. */
  digest: z.string().optional(),
  compiler: z.number().int().positive(),
  /** Hash of the case's task and assertions as they were run. */
  caseHash: z.string(),
})
export type Identity = z.infer<typeof Identity>

/** What one run of the agent took. `cost` is absent when the model has no configured price. */
export const Usage = z.object({
  latencyMs: z.number().nonnegative(),
  tokens: z.number().int().nonnegative(),
  cost: z.number().nonnegative().optional(),
})
export type Usage = z.infer<typeof Usage>

/** One of the repeated runs of a case. Spend assertions are judged over all trials, so they are not listed here. */
export const Trial = z.object({
  status: z.enum(["passed", "failed", "error"]),
  results: z.array(AssertionResult).default([]),
  usage: Usage.optional(),
  unmatched: z.array(z.string()).optional(),
  error: z.string().optional(),
  transcript: Transcript.optional(),
})
export type Trial = z.infer<typeof Trial>

export const Spread = z.object({ min: z.number(), mean: z.number(), max: z.number() })
export type Spread = z.infer<typeof Spread>

/** The trials of a case that runs more than once. */
export const Repetition = z.object({
  /** Fewer trials than this ran when a spend limit was used up. */
  requested: z.number().int().positive(),
  requiredPassRate: z.number().gt(0).max(1),
  /** Passed trials as a fraction of those that ran. */
  passRate: z.number().min(0).max(1),
  trials: z.array(Trial),
  /** Variation between trials, over those that recorded usage. */
  spread: z.object({ latencyMs: Spread, tokens: Spread, cost: Spread.optional() }).optional(),
})
export type Repetition = z.infer<typeof Repetition>

/** One execution of a saved case against a candidate. */
export const Run = z.object({
  id: Id.AgentTestRun,
  caseID: Id.AgentTest,
  candidate: Candidate,
  model: Model,
  /** Absent on results recorded before identities were stored: they cannot be attributed to any configuration. */
  identity: Identity.optional(),
  /** What the run was compiled from. `identity.digest` is its digest. */
  manifest: Release.Manifest.optional(),
  caseRevision: z.number().int().positive().optional(),
  /** The dataset the run used: its revision and a hash of its content. */
  fixtureRevision: z.object({ revision: z.number().int().positive(), hash: z.string() }).optional(),
  /** Calls and approval requests nothing in the case answered. All were denied; none reached a service. */
  unmatched: z.array(z.string()).optional(),
  /** What the run took, all trials together. */
  usage: Usage.optional(),
  /** What was said, when a conversation case ran once. Repeated, each trial holds its own. */
  transcript: Transcript.optional(),
  /** Set when the case runs more than once. `results` then says for each assertion whether it held in every trial. */
  repetition: Repetition.optional(),
  status: RunStatus,
  results: z.array(AssertionResult).default([]),
  /** Present when status is `error`. */
  error: z.string().optional(),
  createdAt: z.string(),
  finishedAt: z.string().nullable().optional(),
})
export type Run = z.infer<typeof Run>
