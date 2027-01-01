export * as AgentTemplates from "./agent-templates"

import { Redact } from "@xone/agent/redact"
import { AgentTemplate } from "@xone/contracts/agent-template"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"

import { Access } from "./access"
import type { AgentStore } from "./agent-store"
import type { Builder } from "./builder"
import { zodErrors } from "./domains/shared"
import type { Workspaces } from "./workspaces"

export interface Input {
  store: Pick<AgentStore.Store, "templates" | "createTemplate" | "removeTemplate">
  workspaces: Workspaces.Service
  exportAgent: Builder.Info["agents"]["export"]
  /** Whether every toolbox the names stand for may be added to a new agent by this person. */
  toolboxesUsable: (names: readonly string[], actor: Auth.Actor | undefined) => boolean
  /** Imports the manifest as a new draft named `name`, never over an existing agent. */
  draftFromManifest: (
    manifest: AgentTemplate.Record["manifest"],
    name: string,
    actor: Auth.Actor | undefined,
  ) => Promise<Builder.Saved | undefined>
  redactionValues: () => readonly string[]
}

/** Approved examples builders start new agents from. A template is data: a manifest of names, copied once. */
export function create(deps: Input): Builder.Info["agentTemplates"] {
  /** Whoever may create an agent here may read the templates. */
  const requireCreator = (actor: Auth.Actor | undefined) => {
    if (!actor) return
    if (!deps.workspaces.enforced()) Access.requireAdmin(actor)
    else deps.workspaces.creationWorkspace(actor)
  }
  const info = (record: AgentTemplate.Record, actor: Auth.Actor | undefined): AgentTemplate.Info => ({
    id: record.id,
    department: record.department,
    name: record.name,
    description: record.description,
    createdAt: record.createdAt,
    usable: deps.toolboxesUsable(
      record.manifest.tools.map((ref) => ref.toolbox),
      actor,
    ),
  })
  const find = async (id: string) => (await deps.store.templates()).find((record) => record.id === id)

  return {
    async list(actor) {
      requireCreator(actor)
      return (await deps.store.templates())
        .map((record) => info(record, actor))
        .toSorted((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name))
    },
    async create(raw, actor) {
      if (actor) Access.requireAdmin(actor)
      const parsed = AgentTemplate.CreateInput.safeParse(raw)
      if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
      const { agentID, department, name, description } = parsed.data
      const exported = await deps.exportAgent(agentID, {}, actor)
      if (!exported) return undefined
      if ("errors" in exported) return exported
      const { lock: _lock, version: _version, "xone-id": _id, ...manifest } = exported.manifest
      const record = AgentTemplate.Record.parse({
        id: Id.create("agentTemplate"),
        department,
        name,
        description,
        manifest: {
          ...manifest,
          // A template carries no connections: how a toolbox signs in is chosen again for the new agent.
          tools: manifest.tools.map(({ auth: _auth, ...ref }) => ref),
          memory: { scope: "user_agent" },
        },
        author: actor?.id ?? "system",
        createdAt: new Date().toISOString(),
      })
      if (Redact.contains(JSON.stringify(record), deps.redactionValues()))
        return { errors: [{ path: ["agentID"], message: "The agent holds a secret value and cannot be a template" }] }
      await deps.store.createTemplate(record)
      return { template: info(record, actor) }
    },
    async remove(id, actor) {
      if (actor) Access.requireAdmin(actor)
      return deps.store.removeTemplate(id)
    },
    async draft(id, raw, actor) {
      requireCreator(actor)
      const parsed = AgentTemplate.DraftInput.safeParse(raw)
      if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
      const record = await find(id)
      if (!record) return undefined
      return deps.draftFromManifest(record.manifest, parsed.data.name, actor)
    },
  }
}
