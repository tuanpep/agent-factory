export * as PlatformSettings from "./platform-settings"

import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Audit } from "@xone/contracts/audit"
import type { Provider } from "@xone/contracts/provider"
import type { Registry } from "@xone/contracts/registry"
import { Settings } from "@xone/contracts/settings"

import type { Builder } from "./builder"
import { conflictFields } from "./domains/shared"
import { Hash } from "./hash"
import { ProviderSwitch } from "./provider-switch"
import type { RegistryStore } from "./registry-store"
import { Revision } from "./revision"

type FieldError = AgentSpecContract.FieldError

/** Everything the settings API needs from the Builder, which owns the settings in force. */
export interface Input {
  store: Pick<RegistryStore.Store, "setSettings">
  settings: () => Settings.Info
  revision: () => number
  /** Makes stored settings the ones in force. */
  adopt: (entry: Revision.Entry<Settings.Info>) => void
  item: (id: string) => Registry.Item | undefined
  provider: (id: string) => Provider.Info | undefined
  teamExists: (teamID: string) => boolean
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  /** Applies what a saved change needs before agents compile again, such as reconnecting MCP servers. */
  changed: (before: Settings.Info, after: Settings.Info) => Promise<void>
  /** Recompiles every agent. */
  refresh: () => void
  /** Restarts background work that waits for settings. */
  resume: () => void
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
    change?: { before: unknown; after: unknown },
  ) => Promise<unknown>
}

export function create(deps: Input) {
  const api: Builder.Info["settings"] = {
    get: () => ({ ...structuredClone(deps.settings()), revision: deps.revision() }),
    update: (input, actor) =>
      deps.serialize(async () => {
        const previous = deps.settings()
        const next = Settings.Info.parse(input)
        const guardrailErrors = settingGuardrailErrors(next.guardrails)
        if (guardrailErrors.length) return { errors: guardrailErrors }
        const profileErrors = settingProfileErrors(next.modelProfiles)
        if (profileErrors.length) return { errors: profileErrors }
        const switchErrors = settingSwitchErrors(next.providerSwitch)
        if (switchErrors.length) return { errors: switchErrors }
        const compactionErrors = settingCompactionErrors(next.compaction.model)
        if (compactionErrors.length) return { errors: compactionErrors }
        // Only a newly named team is checked, so a removed team never blocks saving other settings.
        const unknownTeams = next.personalAgents.teams.flatMap((id, index) =>
          previous.personalAgents.teams.includes(id) || deps.teamExists(id)
            ? []
            : [{ path: ["personalAgents", "teams", index], message: "No team has that ID" }],
        )
        if (unknownTeams.length) return { errors: unknownTeams }
        const expectedRevision = input.revision ?? deps.revision()
        let entry: Revision.Entry<Settings.Info>
        try {
          entry = await deps.store.setSettings(next, expectedRevision)
        } catch (cause) {
          if (!(cause instanceof Revision.ConflictError)) throw cause
          const current = cause.current as Revision.Entry<Settings.Info> | undefined
          if (current) deps.adopt(current)
          deps.refresh()
          return {
            conflict: {
              fields: conflictFields("The platform settings changed in storage; reload and retry."),
              current: current ? { ...current.value, revision: current.revision } : undefined,
            },
          }
        }
        deps.adopt(entry)
        await deps.changed(previous, entry.value)
        deps.refresh()
        deps.resume()
        await deps.recordConfig(
          "config.settings.updated",
          actor?.id ?? null,
          "settings",
          entry.revision,
          Hash.sha256(entry.value),
        )
        const teams = { before: previous.personalAgents.teams, after: entry.value.personalAgents.teams }
        if (Hash.sha256(teams.before) !== Hash.sha256(teams.after))
          await deps.recordConfig(
            "config.personal_agents.changed",
            actor?.id ?? null,
            "personalAgents",
            entry.revision,
            Hash.sha256(entry.value.personalAgents),
            undefined,
            { before: { teams: teams.before }, after: { teams: teams.after } },
          )
        return { ...structuredClone(entry.value), revision: entry.revision }
      }),
    current: () => structuredClone(deps.settings()),
  }

  function settingGuardrailErrors(ids: readonly string[]): FieldError[] {
    const errors: FieldError[] = []
    const seen = new Set<string>()
    ids.forEach((id, index) => {
      const item = deps.item(id)
      if (!item || item.kind !== "guardrail") {
        errors.push({
          path: ["guardrails", index],
          message: item ? `'${item.name}' is a ${item.kind}, not a guardrail` : `Unknown guardrail '${id}'`,
        })
        return
      }
      if (seen.has(id))
        errors.push({ path: ["guardrails", index], message: `Guardrail '${item.name}' is listed twice` })
      seen.add(id)
    })
    return errors
  }

  /** Only new or changed approvals are checked, like profiles. */
  function settingSwitchErrors(next: Settings.Info["providerSwitch"]): FieldError[] {
    if (!next || Hash.sha256(next) === Hash.sha256(deps.settings().providerSwitch ?? null)) return []
    return ProviderSwitch.settingErrors(next, (id) => deps.provider(id))
  }

  /** The summary model is an admin choice: an unknown provider or model is refused, never replaced. */
  function settingCompactionErrors(model: Settings.Info["compaction"]["model"]): FieldError[] {
    if (!model) return []
    const before = deps.settings().compaction.model
    if (before && Hash.sha256(before) === Hash.sha256(model)) return []
    const info = deps.provider(model.provider)
    if (!info)
      return [{ path: ["compaction", "model", "provider"], message: `Unknown model provider '${model.provider}'` }]
    if (info.models.includes(model.model)) return []
    return [
      {
        path: ["compaction", "model", "model"],
        message: `Model '${model.model}' is not available in provider '${info.name}'`,
      },
    ]
  }

  /** Only new or changed profiles are checked, so a provider edit never blocks saving other settings. */
  function settingProfileErrors(profiles: Settings.Info["modelProfiles"]): FieldError[] {
    return profiles.flatMap((profile, index) => {
      const before = deps.settings().modelProfiles.find((entry) => entry.id === profile.id)
      if (before && Hash.sha256(before) === Hash.sha256(profile)) return []
      return [profile, ...profile.fallbacks].flatMap((target, position) => {
        const at = ["modelProfiles", index, ...(position ? ["fallbacks", position - 1] : [])]
        const info = deps.provider(target.provider)
        if (!info) return [{ path: [...at, "provider"], message: `Unknown model provider '${target.provider}'` }]
        if (info.models.includes(target.model)) return []
        return [
          { path: [...at, "model"], message: `Model '${target.model}' is not available in provider '${info.name}'` },
        ]
      })
    })
  }

  return { api }
}
