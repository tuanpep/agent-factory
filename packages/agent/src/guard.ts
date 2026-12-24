export * as Guard from "./guard"

/** Where a guard sees content: the task, a tool's arguments or output, the final reply, or a memory write. */
export const STAGES = ["input", "tool.input", "tool.output", "output", "memory.write"] as const
export type Stage = (typeof STAGES)[number]

/** What a guard decides about the content. `redact` replaces it; `block` stops the operation; `trip` stops the run. */
export type Verdict =
  | { action: "allow" }
  | { action: "redact"; content: string; reason?: string }
  | { action: "block"; reason?: string }
  | { action: "trip"; reason?: string }

/** What a guard does when its `check` throws or rejects. */
export type OnError = "allow" | "block" | "trip"

/** One piece of content offered to a guard through `check`. */
export interface Input {
  stage: Stage
  /** The text or JSON being checked. Redactions from earlier guards are already applied. */
  content: string
  runID: string
  agentID?: string
  userID?: string
  /** Set for `tool.input`, `tool.output` and `memory.write`. */
  callID?: string
  /** Tool name for `tool.input`, `tool.output` and `memory.write`. */
  tool?: string
}

/** One chunk emitted by a streaming output guard. `verdict` records a non-allow decision once. */
export interface Chunk {
  content: string
  verdict?: Verdict
}

/**
 * Incremental adapter for a deterministic output guard. It receives model deltas in order and holds back text that
 * may still become a match, so a split secret or pattern is never published and a redaction verdict is recorded.
 */
export interface Stream {
  push(delta: string): Chunk
  end(): Chunk
}

/** One content guard in the pipeline. */
export interface Guard {
  id: string
  /** Recorded on every `guardrail.tripped` event; defaults to 1. */
  version?: number
  stages: readonly Stage[]
  onError: OnError
  check: (input: Input) => Verdict | Promise<Verdict>
  /**
   * Present when the guard can redact streamed output as it arrives. Guards without it (classifiers and other
   * full-answer checks) evaluate the complete final answer.
   */
  stream?: () => Stream
  /** A deterministic check that may also be applied to each string of a JSON document on its own. */
  perValue?: boolean
  /** Checks the shape of a whole answer, so it is not applied to the text a reply carries beside its tool calls. */
  answerOnly?: boolean
}

/** One non-allow verdict, ready to be published as `guardrail.tripped`. */
export interface Finding {
  stage: Stage
  guardrailID: string
  version: number
  action: "redact" | "block" | "trip"
  reason: string
}

/** The result of evaluating every guard for one stage. `content` is what remains after redactions. */
export interface Outcome {
  action: "allow" | "redact" | "block" | "trip"
  content: string
  findings: Finding[]
}

/**
 * Evaluates guards for one stage in a documented order:
 * 1. Guards run in list order. Guards whose `stages` do not include `input.stage` are skipped.
 * 2. `allow` moves to the next guard.
 * 3. `redact` replaces the content and continues, so later guards see the redacted content.
 * 4. `block` and `trip` are terminal: the guard stops evaluation and no later guard runs. Earlier redactions
 *    stay in the returned content and findings.
 * 5. A thrown or rejected `check` becomes the guard's `onError` verdict: `allow` skips the guard, while
 *    `block` and `trip` stop evaluation with a reason naming the failure.
 */
export async function evaluate(guards: readonly Guard[], input: Input): Promise<Outcome> {
  let content = input.content
  let action: Outcome["action"] = "allow"
  const findings: Finding[] = []
  for (const guard of guards) {
    if (!guard.stages.includes(input.stage)) continue
    const verdict = await Promise.resolve()
      .then(() => guard.check({ ...input, content }))
      .catch((cause: unknown): Verdict => failure(guard, cause))
    if (verdict.action === "allow") continue
    findings.push(finding(guard, input.stage, verdict)!)
    if (verdict.action === "redact") {
      content = verdict.content
      action = "redact"
      continue
    }
    action = verdict.action
    break
  }
  return { action, content, findings }
}

/** Turns a non-allow verdict into the finding recorded on `guardrail.tripped`. */
export function finding(guard: Guard, stage: Stage, verdict: Verdict): Finding | undefined {
  if (verdict.action === "allow") return undefined
  return {
    stage,
    guardrailID: guard.id,
    version: guard.version ?? 1,
    action: verdict.action,
    reason: verdict.reason?.trim() ? verdict.reason : defaultReason(guard, verdict.action),
  }
}

function failure(guard: Guard, cause: unknown): Verdict {
  if (guard.onError === "allow") return { action: "allow" }
  const message = cause instanceof Error ? cause.message : String(cause)
  return { action: guard.onError, reason: `Guardrail '${guard.id}' failed: ${message}` }
}

function defaultReason(guard: Guard, action: "redact" | "block" | "trip"): string {
  if (action === "redact") return `Redacted by guardrail '${guard.id}'.`
  if (action === "block") return `Blocked by guardrail '${guard.id}'.`
  return `Tripped guardrail '${guard.id}'.`
}
