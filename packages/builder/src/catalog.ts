export * as Catalog from "./catalog"

import type { Builder } from "./builder"
import type { Toolboxes } from "./toolboxes"
import type { Workspaces } from "./workspaces"

/** Everything the tool catalog needs from the Builder. */
export interface Input {
  toolboxes: Pick<Awaited<ReturnType<typeof Toolboxes.create>>, "catalogTools" | "catalogCategories">
  workspaces: Pick<Workspaces.Service, "enforced" | "scoped">
}

/** The toolbox catalog narrowed to the workspace the actor works in. */
export function create(deps: Input) {
  const { workspaces } = deps
  const api: Pick<Builder.Info, "catalogTools" | "catalogCategories"> = {
    catalogTools: (query, actor) =>
      workspaces.scoped(
        "toolbox",
        deps.toolboxes.catalogTools(query),
        (tool) => tool.source.toolboxID,
        actor,
        query?.workspaceID,
      ),
    catalogCategories: (actor, workspaceID) => {
      if (!actor || !workspaces.enforced()) return deps.toolboxes.catalogCategories()
      const shown = workspaces.scoped(
        "toolbox",
        deps.toolboxes.catalogTools(),
        (tool) => tool.source.toolboxID,
        actor,
        workspaceID,
      )
      return [...Map.groupBy(shown, (tool) => tool.category)]
        .map(([name, tools]) => ({ name, count: tools.length }))
        .toSorted((left, right) => left.name.localeCompare(right.name))
    },
  }
  return { api }
}
