export * as Definitions from "./definitions"

import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Registry } from "@xone/contracts/registry"

import type { AgentStore } from "../agent-store"
import type { RegistryStore } from "../registry-store"

/** Every stored agent as the Builder holds it in memory. */
export async function agents(store: AgentStore.Store) {
  const entries = await store.entries()
  const details = await Promise.all(
    entries.map(async ({ value: { id } }) => {
      const [versions, labels, maintainers, routing] = await Promise.all([
        store.versions(id),
        store.labels(id),
        store.maintainers(id),
        store.routing(id),
      ])
      return { id, versions, labels, maintainers, routing }
    }),
  )
  return {
    specs: new Map<string, AgentSpec.Info>(entries.map((entry) => [entry.value.id, entry.value])),
    specRevisions: new Map<string, number>(entries.map((entry) => [entry.value.id, entry.revision])),
    agentVersionRecords: new Map(details.map((detail) => [detail.id, detail.versions])),
    agentLabels: new Map(details.map((detail) => [detail.id, detail.labels])),
    agentMaintainers: new Map(details.map((detail) => [detail.id, detail.maintainers])),
    agentRouting: new Map(details.map((detail) => [detail.id, detail.routing])),
    agentChanges: new Map((await store.changeRequests()).map((change) => [change.id, change])),
  }
}

/** Every stored registry item, with its versions, maintainers, change requests and label gates. */
export async function registry(store: RegistryStore.Store) {
  const entries = await store.entries()
  const details = await Promise.all(
    entries.map(async ({ value: { id } }) => ({
      id,
      versions: await store.versions(id),
      maintainers: await store.maintainers(id),
    })),
  )
  const itemHistory = new Map(
    details.map((detail) => [detail.id, new Map(detail.versions.map((record) => [record.version, record]))]),
  )
  return {
    items: new Map<string, Registry.Item>(
      entries.map((entry) => [entry.value.id, { ...entry.value, revision: entry.revision } as Registry.Item]),
    ),
    itemRevisions: new Map<string, number>(entries.map((entry) => [entry.value.id, entry.revision])),
    itemMaintainers: new Map(details.map((detail) => [detail.id, detail.maintainers])),
    itemHistory,
    /** The latest version number of every item that has one. */
    itemVersions: new Map<string, number>(
      [...itemHistory].flatMap(([id, versions]) =>
        versions.size ? [[id, Math.max(...versions.keys())] as const] : [],
      ),
    ),
    /** Keys `${itemID}:${version}` for published versions marked deprecated (when the store carries that flag). */
    deprecatedVersions: new Map<string, true>(
      details.flatMap((detail) =>
        detail.versions.flatMap((version) => {
          const record = version as { deprecated?: boolean; deprecatedAt?: string | null }
          return record.deprecated || record.deprecatedAt ? [[`${detail.id}:${version.version}`, true] as const] : []
        }),
      ),
    ),
    registryChanges: new Map((await store.changeRequests()).map((change) => [change.id, change])),
    /** Promotion gates keyed by `${itemID}\0${label}`. Missing means `{ requireTests: false }`. */
    labelGates: new Map<string, Registry.LabelGate>(
      (await store.labelGates()).map((record) => [`${record.itemID}\0${record.label}`, record.gate]),
    ),
  }
}

/** Puts what `next` holds into the maps of `current`, keeping the objects everything else refers to. */
export function adopt<T extends object>(current: T, next: T): void {
  for (const key of Object.keys(current) as (keyof T)[]) {
    const target = current[key] as Map<unknown, unknown>
    target.clear()
    for (const [id, value] of next[key] as Map<unknown, unknown>) target.set(id, value)
  }
}
