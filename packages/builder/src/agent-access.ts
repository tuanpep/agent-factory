export * as AgentAccess from "./agent-access"

import { AgentSpec } from "@xone/agent/agent-spec"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"

import { Access } from "./access"
import { subagentRefID } from "./domains/shared"
import type { Workspaces } from "./workspaces"

type FieldError = AgentSpecContract.FieldError

/** Who may maintain or read an agent, and what a workspace lets a definition name or an import write over. */
export interface Input {
  maintainers: ReadonlyMap<string, string[]>
  /** The Builder loads workspaces after the domains that need these checks are created. */
  workspaces: () => Workspaces.Service
}

export function create(deps: Input) {
  const agentMaintainers = deps.maintainers

  function requireAgentMaintainer(agentID: string, actor: Auth.Actor): void {
    if (deps.workspaces().hides("agent", agentID, actor)) throw new Access.ForbiddenError("Workspace role required")
    deps.workspaces().requireBuilder("agent", agentID, actor)
    Access.requireAgentMaintainer(agentMaintainers.get(agentID) ?? [], actor)
  }

  function requireAgentRead(agentID: string, actor: Auth.Actor): void {
    if (deps.workspaces().hides("agent", agentID, actor)) throw new Access.ForbiddenError("No agent with that ID")
    Access.requireAgentRead(agentMaintainers.get(agentID) ?? [], actor)
  }

  /**
   * Whether an import writes over `existing` or creates something new. Another workspace's resource named by ID does
   * not exist; one found by name is only a taken name, unless an install admin imports without choosing a workspace.
   */
  function importTarget<T extends { id: string }>(
    kind: "agent" | "registry",
    existing: T | undefined,
    byID: boolean,
    actor: Auth.Actor | undefined,
  ): { existing?: T; workspaceID: string; taken?: boolean } {
    if (!deps.workspaces().enforced() || !actor)
      return { ...(existing ? { existing } : {}), workspaceID: deps.workspaces().defaultID() }
    if (existing && (byID || (Access.isAdmin(actor) && deps.workspaces().requested() === undefined))) {
      if (deps.workspaces().hides(kind, existing.id, actor)) return { workspaceID: deps.workspaces().defaultID() }
      return { existing, workspaceID: deps.workspaces().workspaceOf(kind, existing.id) }
    }
    const workspaceID = deps.workspaces().targetWorkspace(actor)
    if (!existing) return { workspaceID }
    return deps.workspaces().workspaceOf(kind, existing.id) === workspaceID
      ? { existing, workspaceID }
      : { workspaceID, taken: true }
  }

  /** Every stored or published agent definition passes here: it may name only resources of its own workspace. */
  function foreignReferences(spec: AgentSpecContract.Info, workspaceID: string): FieldError[] {
    if (!deps.workspaces().enforced()) return []
    const outside = (kind: "agent" | "toolbox" | "registry" | "knowledge") => (id: string) =>
      deps.workspaces().workspaceOf(kind, id) !== workspaceID
    const parts = (refs: readonly AgentSpecContract.PartRef[]) => refs.map(AgentSpec.partID).some(outside("registry"))
    const fields: [string, boolean][] = [
      ["tools", spec.tools.flatMap((ref) => ("toolbox" in ref ? [ref.toolbox] : [])).some(outside("toolbox"))],
      ["knowledgeBases", (spec.knowledgeBases ?? []).some(outside("knowledge"))],
      ["prompts", parts(spec.prompts)],
      ["routing", parts(AgentSpecContract.promptRefs({ prompts: [], routing: spec.routing }))],
      ["skills", parts(spec.skills)],
      ["policies", parts(spec.policies)],
      ["guardrails", (spec.guardrails ?? []).some(outside("registry"))],
      ["subagents", spec.subagents.map(subagentRefID).some(outside("agent"))],
    ]
    return fields
      .filter(([, foreign]) => foreign)
      .map(([field]) => ({ path: [field], message: "An agent may use only resources in its own workspace" }))
  }

  return { requireAgentMaintainer, requireAgentRead, importTarget, foreignReferences }
}
