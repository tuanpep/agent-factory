export * as Plugins from "./plugins"

import type { Builder } from "./builder"
import { PluginExport } from "./plugin-export"
import { PluginImport } from "./plugin-import"
import type { Toolboxes } from "./toolboxes"
import type { Workspaces } from "./workspaces"

/** Everything package import and export need from the Builder. */
export interface Input {
  links: Parameters<typeof PluginImport.create>[0]["links"]
  skills: Parameters<typeof PluginImport.create>[0]["skills"]
  exportSkill: Parameters<typeof PluginExport.create>[0]["skill"]
  toolboxes: Pick<Awaited<ReturnType<typeof Toolboxes.create>>, "imports" | "exports">
  workspaces: Pick<Workspaces.Service, "hides">
  hasItem: (id: string) => boolean
  hasAgent: (id: string) => boolean
  /** Every secret value this person's export must leave out. */
  secretValues: (userID: string) => string[]
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
}

export function create(deps: Input) {
  const api: Builder.Info["plugins"] = {
    ...PluginImport.create({
      links: deps.links,
      sync: () => deps.serialize(async () => {}),
      skills: deps.skills,
      servers: {
        target: deps.toolboxes.imports.target,
        check: deps.toolboxes.imports.check,
        async save(spec, previous, actor) {
          const saved = await deps.toolboxes.imports.save(spec, previous, actor)
          if (!saved) return undefined
          if ("detail" in saved) {
            const revision = deps.toolboxes.imports.target(saved.detail.id)?.revision ?? 0
            return { id: saved.detail.id, revision }
          }
          return { message: ("errors" in saved ? saved.errors : saved.conflict.fields)[0]?.message ?? "Refused" }
        },
      },
    }),
    ...PluginExport.create({
      skill: deps.exportSkill,
      toolbox: deps.toolboxes.exports.published,
      visible: (id, actor) =>
        Boolean(
          (deps.hasItem(id) && !deps.workspaces.hides("registry", id, actor)) ||
          (deps.hasAgent(id) && !deps.workspaces.hides("agent", id, actor)),
        ),
      secretValues: (actor) => deps.secretValues(actor.id),
    }),
  }
  return { api }
}
