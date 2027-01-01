export * as Definitions from "./definitions"

import type { Agent } from "@xone/agent/agent"
import { AgentSpec as AgentSpecRefs } from "@xone/agent/agent-spec"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Registry } from "@xone/contracts/registry"

import type { AgentStore } from "../agent-store"
import type { RegistryStore } from "../registry-store"
import { Release } from "../release"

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
    personalOwners: new Map(await store.personalOwners()),
  }
}

/** What the Builder and its domains ask of the loaded agent definitions. Every call reads the maps as they are now. */
export function queries(definitions: Awaited<ReturnType<typeof agents>>) {
  const { specs, agentVersionRecords } = definitions

  function latestVersionOfAgent(id: string): AgentStore.VersionRecord | undefined {
    return agentVersionRecords.get(id)?.at(-1)
  }

  function versionRecordOfAgent(id: string, version: number): AgentStore.VersionRecord | undefined {
    return agentVersionRecords.get(id)?.find((record) => record.version === version)
  }

  /** A rename changes the display name, not the pinned version's behavior. */
  function agentWithCurrentName(id: string, agent: Agent.Info): Agent.Info {
    const name = specs.get(id)?.name
    return name === undefined || name === agent.name ? agent : { ...agent, name }
  }

  /** What an error about an item in use may call an agent: its users must not learn a personal agent's name. */
  function masked(spec: AgentSpec.Info) {
    return definitions.personalOwners.has(spec.id) ? { ...spec, name: "a personal agent" } : spec
  }

  /** Agents with a published version that needs this resource to run. */
  function releaseUsersOf(id: string) {
    return releaseUsers(id).map(masked)
  }

  function releaseUsers(id: string) {
    return [...specs.values()].filter((spec) =>
      (agentVersionRecords.get(spec.id) ?? []).some(
        (record) => record.release && Release.references(record.release.manifest).has(id),
      ),
    )
  }

  function usersOf(id: string) {
    return users(id).map(masked)
  }

  function users(id: string) {
    return [...specs.values()].filter(
      (spec) =>
        AgentSpec.promptRefs(spec).some((ref) => AgentSpecRefs.partID(ref) === id) ||
        spec.skills.some((ref) => AgentSpecRefs.partID(ref) === id) ||
        spec.policies.some((ref) => AgentSpecRefs.partID(ref) === id) ||
        spec.guardrails.includes(id),
    )
  }

  /**
   * Whether another agent already has this name. Personal names are unique per owner; shared names among shared
   * agents. One person's "Weekly report" neither blocks nor reveals itself to anyone else.
   */
  function nameTaken(agentID: string, name: string, personalOwnerID = definitions.personalOwners.get(agentID)) {
    return [...specs.values()].some(
      (other) =>
        other.id !== agentID &&
        definitions.personalOwners.get(other.id) === personalOwnerID &&
        other.name.toLowerCase() === name.toLowerCase(),
    )
  }

  return {
    nameTaken,
    latestVersionOfAgent,
    versionRecordOfAgent,
    agentWithCurrentName,
    releaseUsersOf,
    usersOf,
    masked,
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
