export * as PolicyCeiling from "./policy-ceiling"

import type { Audit } from "@xone/contracts/audit"
import type { Registry } from "@xone/contracts/registry"

import type { Builder } from "./builder"
import { conflictFields } from "./domains/shared"
import { Hash } from "./hash"
import type { RegistryStore } from "./registry-store"
import { Revision } from "./revision"

/** Everything the ceiling API needs from the Builder, which owns the ceiling in force. */
export interface Input {
  store: Pick<RegistryStore.Store, "setCeiling">
  current: () => Registry.CeilingDetail
  /** Makes a stored ceiling the one in force. */
  adopt: (entry: Revision.Entry<string | null>) => void
  item: (id: string) => Registry.Item | undefined
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  /** Recompiles every agent. */
  refresh: () => void
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
  ) => Promise<unknown>
}

export function create(deps: Input) {
  const api: Builder.Info["ceiling"] = {
    get: () => deps.current(),
    set: (input, actor) =>
      deps.serialize(async () => {
        if (input.policyID !== null && deps.item(input.policyID)?.kind !== "policy")
          return { errors: [{ path: ["policyID"], message: `Unknown policy '${input.policyID}'` }] }
        const expectedRevision = input.revision ?? deps.current().revision
        let entry: Revision.Entry<string | null>
        try {
          entry = await deps.store.setCeiling(input.policyID, expectedRevision)
        } catch (cause) {
          if (!(cause instanceof Revision.ConflictError)) throw cause
          const current = cause.current as Revision.Entry<string | null> | undefined
          if (current) deps.adopt(current)
          deps.refresh()
          return {
            conflict: {
              fields: conflictFields("The policy ceiling changed in storage; reload and retry."),
              current: current ? { policyID: current.value, revision: current.revision } : undefined,
            },
          }
        }
        deps.adopt(entry)
        deps.refresh()
        await deps.recordConfig(
          "config.ceiling.updated",
          actor?.id ?? null,
          entry.value ?? "none",
          entry.revision,
          Hash.sha256({ policyID: entry.value }),
        )
        return deps.current()
      }),
  }
  return { api }
}
