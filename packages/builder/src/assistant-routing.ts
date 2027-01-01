export * as AssistantRouting from "./assistant-routing"

import type { Agent } from "@xone/agent/agent"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { AgentSpec } from "@xone/contracts/agent-spec"

import type { Access } from "./access"
import type { Workspaces } from "./workspaces"

export interface Input {
  /** The name of the company assistant. Unset: nothing is routed. */
  assistant: () => string | undefined
  agentIDs: () => string[]
  spec: (agentID: string) => AgentSpec.Info | undefined
  record: (agentID: string) => AgentRecord.Info | undefined
  /** The live definition of an agent, with its delegation targets. */
  resolve: (agentID: string) => Promise<Agent.Info | undefined>
  published: (agentID: string) => boolean
  mayUse: (agentID: string, person: Access.Person) => boolean
  /** Why an agent may not start now: paused, suspended, shut down or without an approved version. */
  refusal: (agentID: string, agent: Agent.Info) => string | undefined
  /** Undefined when the account is no longer active. */
  person: (userID: string) => Promise<Access.Person | undefined>
  workspaces: Pick<Workspaces.Service, "enforced" | "workspaceOf" | "memberOfAgent">
}

/** The most agents one run is offered, by name, so the tool's description stays bounded. */
const LIMIT = 50
const OPEN = new Set<AgentRecord.State>(["active", "probation"])

/**
 * What the company assistant may pass work to for one person: its own subagents and the agents in the directory, each
 * only when that person may use it and it may start now. Nothing else is named to the model.
 */
export function create(deps: Input) {
  return async (agent: Agent.Info, run: { userID?: string }): Promise<Agent.Info> => {
    // A run without a person has nobody to route for, so it keeps what its definition names.
    if (agent.name !== deps.assistant() || run.userID === undefined) return agent
    if ([...agent.tools, ...(agent.deferred ?? [])].some((tool) => tool.name === "task")) return agent
    const person = await deps.person(run.userID)
    const declared = agent.subagents ?? []
    const directory = deps
      .agentIDs()
      .filter((agentID) => !declared.includes(agentID) && listed(agentID, agent.id, run.userID!))
    const held = await Promise.all(
      declared.map(async (agentID) => agent.children?.find((child) => child.id === agentID) ?? deps.resolve(agentID)),
    )
    const found = await Promise.all(
      directory.map(async (agentID) => {
        const target = await deps.resolve(agentID)
        const record = deps.record(agentID)
        const purpose = record?.purpose || deps.spec(agentID)?.description
        return target && { ...target, description: purpose || target.description }
      }),
    )
    const byName = found
      .filter((child) => child !== undefined)
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .slice(0, LIMIT)
    const children = [...held.filter((child) => child !== undefined), ...byName]
      .filter((child) => person && usable(child, agent.id, person))
      // The model picks by name, so each name is offered once.
      .filter((child, index, all) => all.findIndex((other) => other.name === child.name) === index)
    return { ...agent, subagents: children.map((child) => child.id), children }
  }

  /** A published directory agent, never someone else's personal one. */
  function listed(agentID: string, assistantID: string, userID: string) {
    const record = deps.record(agentID)
    if (agentID === assistantID || !record || !OPEN.has(record.state) || !deps.published(agentID)) return false
    return record.scope !== "personal" || record.ownerID === userID
  }

  function usable(child: Agent.Info, assistantID: string, person: Access.Person) {
    if (!deps.mayUse(child.id, person) || deps.refusal(child.id, child) !== undefined) return false
    if (!deps.workspaces.enforced()) return true
    return (
      deps.workspaces.workspaceOf("agent", child.id) === deps.workspaces.workspaceOf("agent", assistantID) &&
      (person.role === "admin" || deps.workspaces.memberOfAgent(child.id, person.id))
    )
  }
}
