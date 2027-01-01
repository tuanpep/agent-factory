export * as RunAudit from "./run-audit"

import { Redact } from "@xone/agent/redact"
import { Store } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"
import type { Evaluation } from "@xone/contracts/evaluation"
import { Event } from "@xone/contracts/event"
import type { Release } from "@xone/contracts/release"
import type { Run } from "@xone/contracts/run"
import type { RunAudit } from "@xone/contracts/run-audit"
import { RunTimeline } from "@xone/contracts/run-timeline"
import type { Score } from "@xone/contracts/score"
import { TokenUsage } from "@xone/contracts/token-usage"
import type { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "./access"

export interface Sources {
  runs: Store.Store
  release(agentID: string, version: number): Release.Info | undefined
  /** The input names the agent declares, in the version the run used or, for a draft run, in the draft as it is now. */
  declaredInputs(agentID: string, version?: number): readonly string[]
  toolboxName?(toolboxID: string): string | undefined
  scores(runID: string): Promise<Score.Info[]>
  evaluations(runID: string): Promise<Evaluation.Info[]>
  /** Known secret values of one run, redacted again in case one became known after the run was stored. */
  secrets(runID: string): Promise<readonly string[]>
}

/**
 * The audit projection of one run and everything it delegated, as this actor may read it now. Undefined when there is
 * no such run or it is not theirs, so the two read the same. Access is decided on every call and never kept.
 */
export async function read(sources: Sources, runID: string, actor: Auth.Actor): Promise<RunAudit.Info | undefined> {
  const run = await sources.runs.get(runID)
  if (!run || !Access.canManage(run.userID ?? null, actor)) return undefined
  return { generatedAt: new Date().toISOString(), run: await node(sources, run, actor) }
}

async function node(sources: Sources, run: Run.Info, actor: Auth.Actor): Promise<RunAudit.Node> {
  const delegated = await sources.runs.children(run.id)
  const children = await Promise.all(
    delegated
      .filter((child) => Access.canManage(child.userID ?? null, actor))
      .map((child) => node(sources, child, actor)),
  )
  const [events, waits, writes, scores, evaluations, secrets] = await Promise.all([
    sources.runs.events(run.id),
    sources.runs.waits({ runID: run.id }),
    sources.runs.writes(run.id),
    sources.scores(run.id),
    sources.evaluations(run.id),
    sources.secrets(run.id),
  ])
  const view = RunTimeline.fold(run, events)
  const ended = run.status !== "running"
  const steps = events.flatMap((event) =>
    event.type === "step.finished"
      ? [
          {
            step: event.step,
            time: event.time,
            ...(event.model === undefined ? {} : { model: event.model }),
            ...(event.provider === undefined ? {} : { provider: event.provider }),
            finishReason: event.finishReason,
            usage: event.usage,
          },
        ]
      : [],
  )
  const attempts = events.flatMap(attemptOf)
  const finished = events.findLast((event) => event.type === "run.finished")
  const effects = writes.map((write) => ({
    id: write.id,
    step: write.step,
    callID: write.callID,
    tool: write.tool,
    state: write.state,
    repeatable: write.repeatable,
    ...(write.reconciliation ? { reconciliation: write.reconciliation } : {}),
    createdAt: write.createdAt,
    updatedAt: write.updatedAt,
  }))
  const touched = new Map(
    events.flatMap((event) =>
      (event.type === "tool.called" || event.type === "tool.finished") && event.resources
        ? [[`${event.step}:${event.callID}`, event.resources] as const]
        : [],
    ),
  )
  // The pin each call ran under, else the one the run was accepted with.
  const pinned = new Map(
    events.flatMap((event) =>
      event.type === "tool.called" && event.pin ? [[`${event.step}:${event.callID}`, event.pin] as const] : [],
    ),
  )
  const actions = view.trace.flatMap((item): RunAudit.Action[] => {
    if (item.kind !== "tool") return []
    const effect = effects.find((entry) => entry.step === item.step && entry.callID === item.callID)
    const effectID = effect?.id ?? item.write?.effectID
    // The write record is newer than the result event: a lost answer stays unknown until someone settles it.
    const unsettled =
      (effect?.state === "unknown" || effect?.state === "dispatched") &&
      !effect.reconciliation &&
      item.output !== undefined
    return [
      {
        step: item.step,
        callID: item.callID,
        tool: item.tool,
        ...(item.effect ? { effect: item.effect } : {}),
        grant: grantOf(
          sources,
          pinned.get(`${item.step}:${item.callID}`) ?? run.pins?.find((pin) => pin.toolName === item.tool),
        ),
        resources: touched.get(`${item.step}:${item.callID}`) ?? [],
        ...(item.approval ? { approval: item.approval } : {}),
        ...(item.notRun ? { notRun: item.notRun } : {}),
        state: unsettled ? "unknown" : RunTimeline.toolState(item, ended),
        ...(item.durationMs === undefined ? {} : { durationMs: item.durationMs }),
        ...(item.subagent ? { childRunID: item.subagent.childRunID } : {}),
        ...(effectID ? { effectID } : {}),
      },
    ]
  })
  const version = run.snapshot?.target.kind === "version" ? run.snapshot.target.version : undefined
  const release = version === undefined ? undefined : sources.release(run.agentID, version)
  const inputs = Object.keys(run.inputs ?? {})
  // A caller chooses any other name, so it may hold what an input value would.
  const declared = new Set(sources.declaredInputs(run.agentID, version))
  const fields = inputs.filter((name) => declared.has(name))
  const projection: Omit<RunAudit.Node, "children"> = {
    runID: run.id,
    parentRunID: run.parentRunID,
    sessionID: run.sessionID,
    agentID: run.agentID,
    agent: run.agent,
    initiator: run.userID === undefined ? {} : { userID: run.userID },
    ...(run.origin ? { origin: run.origin } : {}),
    input: { taskCharacters: run.task.length, fields, hiddenFields: inputs.length - fields.length },
    release: {
      ...(run.snapshot ? { target: run.snapshot.target } : {}),
      ...(release ? { digest: release.digest, compiler: release.manifest.compiler } : {}),
    },
    requestedModel: run.model,
    models: [...new Set(steps.flatMap((step) => (step.model ? [step.model] : [])))],
    dependencies: dependencies(run, release),
    status: run.status,
    phase: Event.phase(run.status, events),
    ...(run.stopReason ? { stopReason: run.stopReason } : {}),
    ...(finished?.failure ? { failure: finished.failure } : {}),
    outcome: {
      answered: run.status === "completed" && Boolean(run.answer),
      structuredResult: run.output !== undefined,
      warnings: run.warnings ?? [],
    },
    startedAt: run.createdAt,
    finishedAt: run.finishedAt,
    latencyMs: run.finishedAt ? Math.max(0, Date.parse(run.finishedAt) - Date.parse(run.createdAt)) : null,
    stepCount: run.steps,
    steps,
    ...(attempts.length ? { attempts } : {}),
    actions,
    approvals: waits.map((wait) => ({
      requestID: wait.id,
      callID: wait.callID,
      kind: wait.kind,
      tool: wait.tool,
      attempt: wait.attempt,
      status: wait.status,
      ...(wait.decision?.action === undefined ? {} : { action: wait.decision.action }),
      ...(wait.decision?.by === undefined ? {} : { decidedBy: wait.decision.by }),
      askedAt: wait.createdAt,
      ...(wait.decision ? { decidedAt: wait.decision.at } : {}),
    })),
    effects,
    resources: [...new Set(actions.flatMap((action) => action.resources))],
    notes: notes(view.trace),
    events: events.map((event) => ({
      seq: event.seq,
      time: event.time,
      type: event.type,
      ...(event.type === "tool.called" || event.type === "tool.finished" ? { tool: event.tool } : {}),
    })),
    usage: usage(run, delegated, steps, children, attempts),
    quality: {
      scores: scores.map(({ id, scorerID, value, source, createdAt }) => ({ id, scorerID, value, source, createdAt })),
      evaluations: evaluations.map((record) => ({
        id: record.id,
        policyID: record.policyID,
        status: record.status,
        ...(record.unavailable ? { unavailable: record.unavailable } : {}),
        ...(record.value === undefined ? {} : { value: record.value }),
        ...(record.passed === undefined ? {} : { passed: record.passed }),
        finishedAt: record.finishedAt,
      })),
    },
  }
  return { ...(Redact.value(projection, secrets) as typeof projection), children }
}

/** Read from the pins the run was accepted with, so a later change to the agent or toolbox does not rewrite it. */
function grantOf(sources: Sources, pin: Toolbox.ToolPin | undefined): RunAudit.Grant {
  if (!pin?.toolboxID) return { source: "platform" }
  const name = sources.toolboxName?.(pin.toolboxID)
  return {
    source: "toolbox",
    toolboxID: pin.toolboxID,
    ...(name === undefined ? {} : { toolbox: name }),
    ...(pin.toolboxVersion === undefined ? {} : { version: pin.toolboxVersion }),
  }
}

/** The failed call an event stands for. A rejected key or request, or a rate limit, is not billed. */
function attemptOf(event: Event.Info): RunAudit.Attempt[] {
  if (event.type !== "model.retried" && event.type !== "model.switched" && event.type !== "model.failed") return []
  if (event.type === "model.failed" && event.unsent) return []
  const failed =
    event.type === "model.switched"
      ? { model: event.from, provider: event.fromProvider }
      : { model: event.model, provider: event.provider }
  return [
    {
      step: event.step,
      time: event.time,
      ...(failed.model === undefined ? {} : { model: failed.model }),
      ...(failed.provider === undefined ? {} : { provider: failed.provider }),
      reason: event.reason,
      billing: ["auth", "rate_limit", "bad_request"].includes(event.reason) ? "not_billed" : "unknown",
    },
  ]
}

/**
 * Totals come from the stored run records, never from adding events up, so a replayed or resumed run is counted once.
 * The events only say how complete the record is.
 */
export function usage(
  run: Pick<Run.Info, "id" | "status" | "usage" | "parentRunID">,
  delegated: Run.Info[],
  steps: Pick<RunAudit.Step, "usage">[],
  children: Pick<RunAudit.Node, "usage">[],
  attempts: Pick<RunAudit.Attempt, "billing">[] = [],
): RunAudit.Usage {
  const total = run.usage
  const unreported =
    attempts.filter((attempt) => attempt.billing === "unknown").length +
    children.reduce((sum, child) => sum + (child.usage.unreportedAttempts ?? 0), 0)
  const extra = unreported ? { unreportedAttempts: unreported } : {}
  const own = Store.ownUsage([run as Run.Info, ...delegated]).get(run.id) ?? TokenUsage.empty()
  if (run.status === "running") return { total, own, tokens: "pending", cost: "pending", ...extra }
  const silent = steps.some((step) => !step.usage) || (steps.length === 0 && own.total === 0)
  const complete =
    !silent &&
    unreported === 0 &&
    run.status !== "interrupted" &&
    children.every((child) => child.usage.tokens === "recorded")
  const tokens = complete ? "recorded" : total.total === 0 ? "missing" : "partial"
  if (tokens === "missing") return { total, own, tokens, cost: "missing", ...extra }
  if (total.cost === 0) return { total, own, tokens, cost: total.total === 0 ? "estimated" : "unpriced", ...extra }
  const unpriced =
    tokens === "partial" ||
    steps.some((step) => step.usage && step.usage.total > 0 && step.usage.cost === 0) ||
    children.some((child) => child.usage.cost !== "estimated")
  return { total, own, tokens, cost: unpriced ? "partial" : "estimated", ...extra }
}

/** What the run resolved, from its own pins and its release, without definitions. */
function dependencies(run: Run.Info, release: Release.Info | undefined): RunAudit.Dependency[] {
  return [
    ...(run.parts ?? []).map(({ kind, id, version, hash }) => ({ kind, id, version, hash })),
    ...(run.pins ?? []).map((pin) => ({
      kind: "tool" as const,
      id: pin.toolboxID ?? pin.toolName,
      name: pin.toolName,
      ...(pin.toolboxVersion === undefined ? {} : { version: pin.toolboxVersion }),
      ...(pin.definitionHash === undefined ? {} : { hash: pin.definitionHash }),
    })),
    ...(run.snapshot?.dependencies ?? []).map(({ agentID, version, hash }) => ({
      kind: "agent" as const,
      id: agentID,
      version,
      hash,
    })),
    ...(release?.manifest.agent.knowledgeBases ?? []).map(({ id }) => ({ kind: "knowledge" as const, id })),
  ]
}

function notes(trace: readonly RunTimeline.Item[]): RunAudit.Note[] {
  return trace.flatMap((item): RunAudit.Note[] => {
    switch (item.kind) {
      case "resumed":
        return [{ kind: "resumed", step: item.step }]
      case "compacted":
        return [{ kind: "compacted" }]
      case "retried":
        return [{ kind: "retried", step: item.step, code: item.reason }]
      case "switched":
        return [{ kind: "switched", step: item.step, code: item.to }]
      case "unswitched":
        return [{ kind: "unswitched", step: item.step, code: item.kept }]
      case "loop":
        return [{ kind: "loop", step: item.step, code: item.action }]
      case "guard":
        return [{ kind: "guard", code: `${item.stage}:${item.action}` }]
      case "transform":
        return [{ kind: "transform", code: `${item.stage}:${item.outcome}` }]
      case "budget":
        return [{ kind: "budget", step: item.step, code: item.limit }]
      default:
        return []
    }
  })
}
