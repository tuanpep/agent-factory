export * as Integrations from "./integrations"

import { Engine } from "@xone/agent/engine"
import { Store } from "@xone/agent/store"
import { Integration } from "@xone/contracts/integration"
import type { Run } from "@xone/contracts/run"

import { Access } from "./access"
import type { Artifacts } from "./artifacts"
import type { Admission, RunCaller, RunRequest } from "./builder"
import { Hash } from "./hash"
import { Scoring } from "./scoring"
import { TriggerStore } from "./trigger-store"

/** A request ID that was already used for something else, or work that may not be repeated. */
export class RequestConflictError extends Error {
  override name = "RequestConflictError"
}

/** A bound caller's request, checked against its binding before anything else is looked at. */
export interface Bound {
  binding: Integration.Binding
  /** The request narrowed to the binding's agent and version. */
  request: RunRequest
  identity: Store.RequestInput
}

export interface Started {
  run: Run.Info
  /** True when this request ID had already started the run. */
  replayed: boolean
}

const UNRESOLVED_WARNING = "A write of this run has an unresolved outcome. Do not treat its work as open to repeat."

/** The binding that governs a caller, if it ever had one. Signed-in people are never bound. */
export function callerOf(caller: RunCaller): Integration.Caller | undefined {
  if ("triggerID" in caller) return { kind: "trigger", triggerID: caller.triggerID as never }
  return caller.agentKey ? { kind: "agent_key", keyID: caller.agentKey.id as never } : undefined
}

/** How a caller is named in the run store: unique across kinds, so no two callers share a request ID. */
export function scopeOf(caller: Integration.Caller): string {
  return `${caller.kind}:${TriggerStore.callerID(caller)}`
}

export function create(options: {
  store: TriggerStore.Store
  engine: () => Engine.Engine
  artifacts: Artifacts.Service | undefined
  /** The output schema a published version declares. */
  outputSchema: (agentID: string, version: number) => unknown
}) {
  const runs = () => options.engine().store

  /** Throws unless the caller's binding allows the operation. Undefined for a caller that was never bound. */
  async function authorize(caller: Integration.Caller | undefined, operation: Integration.Operation) {
    const binding = caller && (await options.store.bindingOf(caller))
    if (!binding) return undefined
    if (binding.revokedAt !== null) throw new Access.ForbiddenError("This caller's integration binding was revoked")
    if (!binding.operations.includes(operation))
      throw new Access.ForbiddenError(`This caller's integration binding does not allow '${operation}'`)
    return binding
  }

  /**
   * A bound caller may start only its binding's agent at its approved version, with a request ID, and no draft, label,
   * session or file of its choosing.
   */
  async function constrain(caller: RunCaller, request: RunRequest): Promise<Bound | undefined> {
    const identity = callerOf(caller)
    const binding = await authorize(identity, "start")
    if (!binding || !identity) return undefined
    const targets = "agentKey" in caller ? caller.agentKey?.agentID : request.agentID
    if (targets !== binding.agentID || (request.agentID !== undefined && request.agentID !== binding.agentID))
      throw new Access.ForbiddenError("This caller's integration binding does not expose that agent")
    if (request.draft || request.expectedDraftRevision !== undefined)
      throw new Access.ForbiddenError("Bound callers may not run drafts")
    if (request.label !== undefined || (request.version !== undefined && request.version !== binding.version))
      throw new Access.ForbiddenError(`This caller's integration binding exposes only version ${binding.version}`)
    if (request.sessionID !== undefined || request.attachments?.length)
      throw new Access.ForbiddenError("Bound callers may not continue sessions or attach files")
    const requestID = Integration.RequestID.safeParse(request.requestID)
    if (!requestID.success)
      throw new Engine.InputError(
        `A bound caller needs a request ID: send ${Integration.REQUEST_ID_HEADER} with up to 200 letters, digits or . _ : ~ -`,
      )
    // What the caller sent, not what was rendered from it, so editing a template does not make a redelivery new.
    const payload = request.payload ?? { task: request.task, inputs: request.inputs }
    return {
      binding,
      request: { ...request, agentID: binding.agentID, version: binding.version },
      identity: {
        caller: scopeOf(identity),
        id: requestID.data,
        digest: Hash.sha256({ agentID: binding.agentID, payload }),
      },
    }
  }

  /** The run this request ID already started. The same ID with other input is refused. */
  async function replay(bound: Pick<Bound, "identity">): Promise<Started | undefined> {
    const found = await runs().request(bound.identity.caller, bound.identity.id)
    if (!found) return undefined
    if (found.digest !== bound.identity.digest)
      throw new RequestConflictError("This request ID was already used with different input")
    const run = await runs().get(found.runID)
    if (!run) throw new RequestConflictError("This request ID already started a run that no longer exists")
    return { run, replayed: true }
  }

  /** The run's writes and those of every run it delegated to. */
  async function writesOf(runID: string): Promise<Run.Write[]> {
    const [own, children] = await Promise.all([runs().writes(runID), runs().children(runID)])
    return [...own, ...(await Promise.all(children.map((child) => writesOf(child.id)))).flat()]
  }

  /**
   * Refuses new work that repeats a payload while an earlier run of it has a write that may have happened: a fresh run
   * would report success for work that is not known to be undone.
   */
  async function assertRepeatable(bound: Bound) {
    for (const runID of await runs().requestRuns(bound.identity.caller, bound.identity.digest)) {
      if ((await writesOf(runID)).some((write) => !write.repeatable && Store.held(write)))
        throw new RequestConflictError(
          `Run ${runID} made a write with an unresolved outcome for the same input. It must be reviewed before this work is run again.`,
        )
    }
  }

  /** Starts an admitted run, answering with the other delivery's run when that one bound the request ID first. */
  function launch(bound: Pick<Bound, "identity"> | undefined, start: Engine.StartInput): Promise<Started> {
    return options
      .engine()
      .start(start)
      .then(
        (run) => ({ run, replayed: false }),
        async (cause: unknown) => {
          const winner = bound && cause instanceof Store.DuplicateRequestError ? await replay(bound) : undefined
          if (winner) return winner
          throw cause
        },
      )
  }

  return {
    authorize,
    constrain,
    replay,
    assertRepeatable,
    launch,

    /** Starts a run for any trigger or key: bound ones at most once per request ID, others as before. */
    async start(
      caller: RunCaller,
      request: RunRequest,
      admit: (caller: RunCaller, request: RunRequest) => Promise<Admission>,
      /** Kept out of the request, so it never changes what makes two deliveries the same. */
      traceLink?: Run.TraceLink,
    ): Promise<Started> {
      const bound = await constrain(caller, request)
      const found = bound && (await replay(bound))
      if (found) return found
      const { start } = await admit(caller, request)
      return launch(bound, { ...start, ...(traceLink ? { traceLink } : {}) })
    },

    /**
     * A bound caller's view of its run: never the definitions it ran with, and its results only when the binding
     * allows `outcome`.
     */
    async project(run: Run.Info, binding: Integration.Binding): Promise<Run.Info> {
      const { pins: _pins, parts: _parts, snapshot: _snapshot, warnings, output, citations, ...rest } = run
      const { presentation, ...plain } = rest
      const unresolved = (await writesOf(run.id)).some(Store.held)
      const full = binding.operations.includes("outcome")
      const notes = [...(full ? (warnings ?? []) : []), ...(unresolved ? [UNRESOLVED_WARNING] : [])]
      return {
        ...plain,
        ...(full
          ? {
              ...(output === undefined ? {} : { output }),
              ...(citations ? { citations } : {}),
              ...(presentation ? { presentation } : {}),
            }
          : { answer: null }),
        ...(notes.length ? { warnings: notes } : {}),
      }
    },

    /** The typed status of the run one of this caller's requests started. Undefined for any other request. */
    async status(caller: Integration.Caller, requestID: string): Promise<Integration.Status | undefined> {
      const binding = await authorize(caller, "status")
      if (!binding) return undefined
      const found = await runs().request(scopeOf(caller), requestID)
      const run = found && (await runs().get(found.runID))
      if (!run) return undefined
      const writes = await writesOf(run.id)
      const version = run.snapshot?.target.kind === "version" ? run.snapshot.target.version : undefined
      const schema = version === undefined ? undefined : options.outputSchema(run.agentID, version)
      const artifacts = binding.operations.includes("outcome")
        ? await options.artifacts?.listWorkspace(run.id)
        : undefined
      return {
        requestID,
        bindingID: binding.id,
        runID: run.id,
        agentID: run.agentID,
        ...(version === undefined ? {} : { version }),
        status: run.status,
        ...(run.stopReason ? { stopReason: run.stopReason } : {}),
        createdAt: run.createdAt,
        finishedAt: run.finishedAt,
        unresolved: writes.some(Store.held),
        ...(binding.operations.includes("outcome")
          ? {
              outcome: {
                // A result its completion rules did not accept is not handed on as one.
                ...(run.status === "completed" &&
                !Scoring.flagged(run) &&
                run.output !== undefined &&
                schema !== undefined
                  ? { output: { value: run.output, schemaDigest: Hash.sha256(schema) } }
                  : {}),
                writes: writes.map((write) => ({
                  effectID: write.id,
                  runID: write.runID,
                  tool: write.tool,
                  state: write.state,
                  ...(write.reconciliation
                    ? {
                        reconciliation: {
                          outcome: write.reconciliation.outcome,
                          reference: write.reconciliation.reference,
                          url: write.reconciliation.url,
                        },
                      }
                    : {}),
                })),
                artifacts: (artifacts ?? []).map((artifact) => ({
                  id: artifact.id,
                  filename: artifact.filename,
                  mediaType: artifact.mediaType,
                  sizeBytes: artifact.sizeBytes,
                })),
              },
            }
          : {}),
      }
    },
  }
}
