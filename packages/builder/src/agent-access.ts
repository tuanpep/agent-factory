export * as AgentAccess from "./agent-access"

import { AgentSpec } from "@xone/agent/agent-spec"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { Toolbox } from "@xone/contracts/toolbox"

import { Access } from "./access"
import { subagentRefID } from "./domains/shared"
import type { ToolboxStore } from "./toolbox-store"
import type { Workspaces } from "./workspaces"

type FieldError = AgentSpecContract.FieldError

/** Who may maintain or read an agent, and what a workspace lets a definition name or an import write over. */
export interface Input {
  maintainers: ReadonlyMap<string, string[]>
  /** Each personal agent and its owner. Nobody else reads or changes it, admins included. */
  personalOwners: ReadonlyMap<string, string>
  /** The Builder loads workspaces after the domains that need these checks are created. */
  workspaces: () => Workspaces.Service
  /** The Builder loads toolboxes after the domains that need these checks are created. */
  toolbox: (id: string) => ToolboxStore.HeadRecord | undefined
  canReadToolbox: (head: ToolboxStore.HeadRecord, actor: Access.Person) => boolean
  knowledgeBase: (id: string) => Knowledge.Info | undefined
}

export function create(deps: Input) {
  const agentMaintainers = deps.maintainers

  /** The owner of a personal agent maintains it, and needs no workspace role for it. */
  function personal(agentID: string, actor: Auth.Actor): boolean {
    const owner = deps.personalOwners.get(agentID)
    if (Access.hiddenFrom(owner, actor.id)) throw new Access.ForbiddenError("No agent with that ID")
    return owner !== undefined
  }

  function requireAgentMaintainer(agentID: string, actor: Auth.Actor): void {
    if (personal(agentID, actor)) return
    if (deps.workspaces().hides("agent", agentID, actor)) throw new Access.ForbiddenError("Workspace role required")
    deps.workspaces().requireBuilder("agent", agentID, actor)
    Access.requireAgentMaintainer(agentMaintainers.get(agentID) ?? [], actor)
  }

  function requireAgentRead(agentID: string, actor: Auth.Actor): void {
    if (personal(agentID, actor)) return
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
    // A personal agent delegates to nobody, and nobody delegates to one: a child run would carry the conversation out.
    if (deps.personalOwners.has(spec.id) && spec.subagents.length)
      return [{ path: ["subagents"], message: "A personal agent cannot delegate to other agents" }]
    const personal = spec.subagents.findIndex((ref) => deps.personalOwners.has(subagentRefID(ref)))
    if (personal !== -1)
      return [{ path: ["subagents", personal], message: `Unknown agent '${subagentRefID(spec.subagents[personal]!)}'` }]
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

  function mayUseToolbox(id: string, actor: Access.Person): boolean {
    const head = deps.toolbox(id)
    return !head || deps.canReadToolbox(head, actor)
  }

  /**
   * The toolboxes and knowledge bases a definition names that its author may not use. What `current`, the definition
   * being edited, already names in exactly the same way is left alone, so a maintainer who may not use a colleague's
   * tool can still edit the rest. Runs check again who may use a toolbox in a draft and who may search a base.
   */
  function unusableReferences(
    spec: Pick<AgentSpecContract.Info, "tools" | "knowledgeBases">,
    actor: Auth.Actor,
    current?: AgentSpecContract.Info,
  ): FieldError[] {
    return [
      ...spec.tools.flatMap((ref, index) =>
        !("toolbox" in ref) ||
        mayUseToolbox(ref.toolbox, actor) ||
        current?.tools.some((held) => Bun.deepEquals(held, ref))
          ? []
          : [{ path: ["tools", index], message: `Unknown toolbox '${ref.toolbox}'` }],
      ),
      ...(spec.knowledgeBases ?? []).flatMap((id, index) => {
        const base = deps.knowledgeBase(id)
        return (base && Access.canReadKnowledge(base, actor)) || current?.knowledgeBases?.includes(id)
          ? []
          : [{ path: ["knowledgeBases", index], message: `Unknown knowledge base '${id}'` }]
      }),
    ]
  }

  /**
   * Why a person may not run a draft that compiled to these tools. A shared credential answers for whoever runs it, and
   * nobody with access has published the draft, so each person needs access themselves.
   */
  function draftRefusal(pins: readonly Toolbox.ToolPin[], actor: Access.Person): string | undefined {
    return pins.every((pin) => pin.toolboxID === undefined || mayUseToolbox(pin.toolboxID, actor))
      ? undefined
      : "This agent's draft uses a private toolbox you have no access to. Ask an admin or the toolbox's maintainer to share it with you."
  }

  return {
    requireAgentMaintainer,
    requireAgentRead,
    importTarget,
    foreignReferences,
    mayUseToolbox,
    unusableReferences,
    draftRefusal,
  }
}
