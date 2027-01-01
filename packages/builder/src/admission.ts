export * as Admissions from "./admission"

import type { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import { Input } from "@xone/agent/input"
import type { Store } from "@xone/agent/store"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "./access"
import type { Builder } from "./builder"
import { Definitions } from "./domains/definitions"
import type { AgentSelector, PersonCaller } from "./domains/shared"
import type { ReleaseRule } from "./release-rule"
import type { Triggers } from "./triggers"
import type { Workspaces } from "./workspaces"

type RunCaller = Builder.RunCaller
type RunRequest = Builder.RunRequest
type Admission = Builder.Admission

/** Everything deciding whether a caller may run a request reads. */
export interface Deps {
  options: Pick<Builder.Options, "activeUser" | "artifacts">
  definitions: Awaited<ReturnType<typeof Definitions.agents>>
  workspaces: Workspaces.Service
  /** Why a person may not run a draft with these tools. */
  draftRefusal: (pins: readonly Toolbox.ToolPin[], actor: Access.Person) => string | undefined
  runs: Pick<Store.Store, "get" | "getSession">
  /** Integration bindings. Triggers, which own them, start runs through `admitRun` and are created after it. */
  automation: () => Pick<ReturnType<typeof Triggers.create>, "constrain" | "assertRepeatable">
  defaultAgentID: () => string | undefined
  resolveAgent: (agentID: string, selector?: AgentSelector) => Promise<Agent.Info | undefined>
  /** Whether this person may still add to a conversation that belongs to a project. */
  mayContinue?: (sessionID: string, actor: Access.Person) => Promise<boolean>
  /** Why this agent may not start a run. */
  agentRefusal?: (agentID: string) => string | undefined
  /** Whether any personal agent exists, which the engine's own list of agents must then not reach. */
  hasPersonal?: () => boolean
  /** Whether this is the person's own personal agent, which runs its draft for them and for their schedules. */
  owns?: (agentID: string, userID: string) => boolean
  /** Whether this is someone else's personal agent. */
  hidden?: (agentID: string, userID: string) => boolean
  /** Whether this person may run the agent. A missing grant is refused without naming the agent. */
  mayUse?: (agentID: string, userID: string, role: Access.Person["role"]) => boolean
  /** Listed agents a person may see and not run. A hidden agent stays unnamed. */
  maySee?: (agentID: string, userID: string, role: Access.Person["role"]) => boolean
  /** The principal a run acts as, when the agent acts as itself. */
  principalOf?: (agentID: string) => string | undefined
  /** Separation of duties: which versions and drafts a shared agent may run. */
  releaseRule?: Pick<ReleaseRule.Service, "held" | "treeRefusal">
}

export function create(deps: Deps) {
  const { options, workspaces, runs } = deps
  const { specs, agentMaintainers, agentVersionRecords, agentLabels } = deps.definitions
  const resolveAgentFor = deps.resolveAgent

  /** Who may run which definition of an agent, for a run being admitted and for its preview. */
  function requireRunRights(
    spec: AgentSpecContract.Info,
    person: PersonCaller | undefined,
    draft: boolean | undefined,
    runnerID?: string,
  ) {
    const maintainers = agentMaintainers.get(spec.id) ?? []
    if (person && !workspaces.mayRun(spec.id, person.actor))
      throw new Access.ForbiddenError("This agent belongs to another workspace")
    if (person && workspaces.enforced()) workspaces.assertWritable(workspaces.workspaceOf("agent", spec.id))
    const mayRunDraft =
      (!!person && !person.agentKey && Access.canMaintain(maintainers, person.actor)) ||
      (!person && runnerID !== undefined && !!deps.owns?.(spec.id, runnerID))
    if (draft && person) Access.requireAgentRead(maintainers, person.actor)
    // With nothing published, a run that names no draft would still execute the draft.
    if (!mayRunDraft && !agentVersionRecords.get(spec.id)?.length)
      throw new Access.NotPublishedError(
        `Agent '${spec.name}' has nothing published yet. Publish a version to run it: until then only its maintainers and admins can run its draft.`,
      )
  }

  /** The definition a run gets, before its input is looked at. */
  async function selectAgent(
    agentID: string | undefined,
    selector: AgentSelector | undefined,
    expectedDraftRevision: number | undefined,
  ) {
    const agent = agentID === undefined ? undefined : await resolveAgentFor(agentID, selector)
    if (!agent) return undefined
    const revision = agent.target?.kind === "draft" ? agent.target.revision : undefined
    if (expectedDraftRevision !== undefined && expectedDraftRevision !== revision)
      throw new Engine.StaleDraftError(expectedDraftRevision, revision)
    return agent
  }

  /**
   * Whether a trigger acting as `runAs` may continue a session: that user's own, with no admin override, while the
   * account is enabled and the workspace of the session's current agent is still theirs and writable.
   */
  async function mayContinueAs(runAs: string, ownerID: string | undefined, agentID: string) {
    if (ownerID !== runAs) return false
    const account = await options.activeUser?.(runAs)
    if (!account) return false
    if (!workspaces.enforced()) return true
    // As for any automation, an admin needs no membership; an archived workspace takes no runs from anyone.
    if (account.role !== "admin" && !workspaces.memberOfAgent(agentID, runAs)) return false
    try {
      workspaces.assertWritable(workspaces.workspaceOf("agent", agentID))
      return true
    } catch (cause) {
      if (cause instanceof Access.ForbiddenError) return false
      throw cause
    }
  }

  /** See `Builder.Info.admitRun`. */
  async function admitRun(caller: RunCaller, requested: RunRequest): Promise<Admission> {
    const person = "actor" in caller ? caller : undefined
    const trigger = "runAs" in caller ? caller : undefined
    const key = person?.agentKey
    if (key) {
      if (requested.sessionID !== undefined) throw new Access.ForbiddenError("Agent API keys may only start new runs")
      if (requested.agentID !== undefined && requested.agentID !== key.agentID)
        throw new Access.ForbiddenError("This API key may only start runs of its agent")
      if (requested.draft) throw new Access.ForbiddenError("Agent API keys may not run agent drafts")
    }
    // A bound caller's request is narrowed to its binding here, so no entry point can widen it.
    const bound = await deps.automation().constrain(caller, requested)
    const request = bound?.request ?? requested
    const { task, inputs, label, version, draft, expectedDraftRevision, sessionID, attachments } = request

    const session = sessionID === undefined ? undefined : await runs.getSession(sessionID)
    // A conversation transfer moves a session to another agent, and its latest run says which.
    const previous = session?.lastRunID ? await runs.get(session.lastRunID) : undefined
    const sessionAgentID = previous?.agentID ?? session?.agentID
    if (
      sessionID !== undefined &&
      !(
        session &&
        (person
          ? Access.canManage(session.userID ?? null, person.actor) && workspaces.mayRun(session.agentID, person.actor)
          : await mayContinueAs(trigger!.runAs, session.userID, sessionAgentID!)) &&
        ((await deps.mayContinue?.(
          session.id,
          person?.actor ?? { id: trigger!.runAs as Access.Person["id"], role: "contributor" },
        )) ??
          true)
      )
    )
      throw new Access.SessionNotFoundError("No session with that ID")
    const agentID = key?.agentID ?? request.agentID ?? sessionAgentID ?? deps.defaultAgentID()
    if (session && request.agentID !== undefined && request.agentID !== sessionAgentID) {
      const name = specs.get(sessionAgentID ?? session.agentID)?.name ?? session.agent
      throw new Engine.ConflictError(`Session '${session.id}' uses agent '${name}', not '${request.agentID}'`)
    }

    const account = trigger ? await deps.options.activeUser?.(trigger.runAs) : undefined
    const runner = person?.actor ?? (trigger ? { id: trigger.runAs, role: account?.role ?? "contributor" } : undefined)
    // Someone else's personal agent is not there at all, and is answered like an ID that never existed.
    const unseen = agentID !== undefined && !!runner && !!deps.hidden?.(agentID, runner.id)
    if (unseen && !person) throw new Engine.UnknownError("No agent you can use has that ID")
    const spec = agentID === undefined || unseen ? undefined : specs.get(agentID)
    if (spec && runner && deps.mayUse && !deps.mayUse(spec.id, runner.id, runner.role)) {
      if (deps.maySee?.(spec.id, runner.id, runner.role)) throw new Access.ForbiddenError("You cannot use this agent")
      throw new Engine.UnknownError("No agent you can use has that ID")
    }
    if (spec) requireRunRights(spec, person, draft, runner?.id)
    if (spec) {
      const refusal = deps.agentRefusal?.(spec.id)
      if (refusal) throw new Access.ForbiddenError(refusal)
    }

    // The engine keeps these pins over anything the request names, so a different name is refused, not dropped.
    const held = session && Engine.sessionPin(session, previous)
    if (held && (version !== undefined || label !== undefined)) {
      const labels = agentLabels.get(sessionAgentID!)
      const runsVersion = held.version ?? labels?.production
      const named = version ?? labels?.[label!]
      if (named === undefined || named !== runsVersion)
        throw new Access.SelectorConflictError(
          version !== undefined ? "version" : "label",
          `This session is pinned to ${runsVersion === undefined ? "the configuration it started with" : `version ${runsVersion}`}, not ${version !== undefined ? `version ${version}` : `label '${label}'`}. Start a new session to run another one.`,
        )
    }

    const files: Input.FileInfo[] = []
    if (attachments?.length) {
      if (sessionID === undefined)
        throw new Engine.InputError("Attachments need a session workspace: upload them to a session first")
      for (const artifactID of attachments) {
        const info = await options.artifacts?.sessionInfo(sessionID, artifactID)
        if (!info) throw new Engine.InputError(`Attachment '${artifactID}' is not in this session workspace`)
        files.push({ filename: info.filename, mediaType: info.mediaType })
      }
    }

    // The same selection `engine.start` makes. The engine checks the input again against what it resolves.
    const selector: AgentSelector | undefined = held
      ? {
          ...(draft ? { draft } : held.version === undefined ? {} : { version: held.version }),
          ...(held.policyPins?.length ? { policyPins: held.policyPins } : {}),
        }
      : draft
        ? "draft"
        : version !== undefined
          ? { version }
          : label !== undefined
            ? { label }
            : undefined
    const agent = unseen ? undefined : await selectAgent(agentID, selector, expectedDraftRevision)
    if (spec && deps.releaseRule?.held(spec.id)) {
      const maintains =
        !!person && !person.agentKey && Access.canMaintain(agentMaintainers.get(spec.id) ?? [], person.actor)
      if (agent?.target?.kind === "draft" && !maintains)
        throw new Access.ForbiddenError("Only a maintainer may run the draft of a shared agent.")
      // Nothing is live until someone promotes a version, and publishing does not do that here.
      if (!agent && selector === undefined && agentVersionRecords.get(spec.id)?.length)
        throw new Access.ForbiddenError("No approved version of this agent is live yet.")
    }
    const unapproved = agent && deps.releaseRule?.treeRefusal(agent)
    if (unapproved) throw new Access.ForbiddenError(unapproved)

    // The engine's own refusal lists every agent of the install.
    if (
      !agent &&
      person &&
      (workspaces.enforced() || deps.mayUse) &&
      (!Access.isAdmin(person.actor) || deps.hasPersonal?.())
    )
      throw new Engine.UnknownError(
        spec && deps.mayUse && !deps.mayUse(spec.id, person.actor.id, person.actor.role)
          ? deps.maySee?.(spec.id, person.actor.id, person.actor.role)
            ? "You cannot use this agent"
            : "No agent you can use has that ID"
          : spec
            ? "This agent has no runnable configuration for that selection"
            : `Unknown agent '${agentID ?? ""}'`,
      )
    const refusal =
      person && agent?.target?.kind === "draft" ? deps.draftRefusal(Engine.toolPins(agent), person.actor) : undefined
    if (refusal !== undefined) throw new Access.ForbiddenError(refusal)
    if (agent && !request.app) {
      const checked = Input.validate(agent.input, {
        ...(task === undefined ? {} : { task }),
        ...(inputs === undefined ? {} : { inputs }),
        files,
      })
      if ("errors" in checked)
        throw new Engine.InputError(
          checked.errors.map((error) => `${error.path.join(".") || "input"}: ${error.message}`).join("; "),
        )
    }

    // Naming the agent that was checked makes the engine refuse if the session moves to another meanwhile. A message
    // joining a running session is left as sent.
    const startAs = previous?.status === "running" ? request.agentID : agentID
    if (bound) await deps.automation().assertRepeatable(bound)
    return {
      ...(agent ? { agent } : {}),
      start: {
        ...(task === undefined ? {} : { task }),
        ...(inputs === undefined ? {} : { inputs }),
        ...(startAs === undefined ? {} : { agentID: startAs }),
        ...(label === undefined ? {} : { label }),
        ...(version === undefined ? {} : { version }),
        ...(draft === undefined ? {} : { draft }),
        ...(expectedDraftRevision === undefined ? {} : { expectedDraftRevision }),
        ...(sessionID === undefined ? {} : { sessionID }),
        ...(attachments === undefined ? {} : { attachments }),
        files,
        userID: person ? person.actor.id : trigger!.runAs,
        ...(agentID && deps.principalOf?.(agentID) ? { principalID: deps.principalOf(agentID) } : {}),
        origin: trigger
          ? { kind: trigger.transport, triggerID: trigger.triggerID }
          : key && (bound || (person!.transport !== "mcp" && person!.transport !== "a2a"))
            ? { kind: "agent_key", keyID: key.id }
            : person!.transport === "a2a" || person!.transport === "mcp"
              ? {
                  kind: person!.transport,
                  ...(key ? { keyID: key.id } : {}),
                  ...(person!.transport === "mcp" && person!.grant
                    ? { grantID: person!.grant.id, clientID: person!.grant.clientID }
                    : {}),
                  ...(person!.canAnswer === undefined ? {} : { canAnswer: person!.canAnswer }),
                  ...(person!.transport === "a2a" && person!.asksWait !== undefined
                    ? { asksWait: person!.asksWait }
                    : {}),
                }
              : { kind: person!.transport },
        ...(trigger ? { triggerID: trigger.triggerID } : {}),
        ...(trigger?.transport === "webhook" ? { tainted: true } : {}),
        ...(bound ? { request: bound.identity } : {}),
      },
    }
  }

  return { requireRunRights, selectAgent, admitRun }
}
