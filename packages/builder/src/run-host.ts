export * as RunHost from "./run-host"

import type { Agent } from "@xone/agent/agent"
import { Engine } from "@xone/agent/engine"
import type { Host } from "@xone/agent/host"
import { ModelCapabilities } from "@xone/agent/model/capabilities"
import { Redact } from "@xone/agent/redact"
import type { Store } from "@xone/agent/store"
import { Memory } from "@xone/contracts/memory"
import type { Provider } from "@xone/contracts/provider"
import type { Run } from "@xone/contracts/run"
import type { Settings } from "@xone/contracts/settings"
import type { Toolbox } from "@xone/contracts/toolbox"

import type { Access } from "./access"
import type { Builder } from "./builder"
import type { ReleasedAgent } from "./domains/shared"
import { MemoryStore } from "./memory-store"
import { ProviderSwitch } from "./provider-switch"
import type { Secrets } from "./secrets"
import type { Workspaces } from "./workspaces"

/** What the engine asks of the Builder while a run is going. */
export interface Input {
  options: Pick<Builder.Options, "model" | "activeUser" | "native" | "attachments">
  runs: Store.Store
  maintainers: ReadonlyMap<string, string[]>
  workspaces: Workspaces.Service
  draftRefusal: (pins: readonly Toolbox.ToolPin[], actor: Access.Person) => string | undefined
  /** Which of these knowledge bases an account may search. */
  readableKnowledge: NonNullable<Host.Options["readableKnowledge"]>
  /** Why the automation that started a run may no longer make calls with it. */
  runRefusal: (run: Run.Info) => Promise<string | undefined>
  /** Why this agent's state stops a run that is already going. */
  agentRefusal?: (agentID: string) => string | undefined
  /** Why this agent may not start a run, including a delegated child. */
  delegates?: Host.Options["delegates"]
  startRefusal?: Host.Options["agentRefusal"]
  /** Why the version a run was accepted with may not run, checked again when a run continues. */
  releaseRefusal?: (agentID: string, target?: Run.Target) => string | undefined
  /** What the agent's risk tier holds every call to right now. */
  floor?: Host.Options["floor"]
  /** Owner and backup who may answer for a run that acted as the agent. */
  answersFor?: (agentID: string) => { ownerID: string | null; backupOwnerID: string | null } | undefined
  currentProvider: NonNullable<Host.Options["currentProvider"]>
  /** Refuses a model call to a service that is not approved for processing, once enforced. */
  gate: NonNullable<Host.Options["gate"]>
  /** Platform guards applied to every run, before an agent's own. */
  guards: NonNullable<Host.Options["guards"]>
  providers: ReadonlyMap<string, { info: Provider.Info }>
  providerKeys: ReadonlyMap<string, string>
  switchApprovals: () => ProviderSwitch.Approvals
  memoryStore: MemoryStore.Store
  /** Whether others than the person a run is for read what it answers. */
  sharedRun?: (runID: string) => Promise<boolean>
  settings: () => Settings.Info
  secrets: Pick<Secrets.Scoped, "valuesFor">
  refreshSecrets: () => Promise<unknown>
  runSecrets: ReadonlyMap<string, string[]>
  redactionValues: () => string[]
}

export type Answers = { ownerID: string | null; backupOwnerID: string | null } | undefined

/** Who may answer a wait of this run: the person it is for, or the owner and backup when the agent acted. */
export function recipients(run: Run.Info, answers: Answers): string[] {
  if (run.principalID) return [answers?.ownerID, answers?.backupOwnerID].filter((id): id is string => !!id)
  return run.userID ? [run.userID] : []
}

/** The engine and `authorizeCall` share this rule. Admins stay as a recorded fallback. */
export function mayAnswer(run: Run.Info, responder: Pick<Engine.Responder, "id" | "admin">, answers: Answers) {
  return responder.admin || recipients(run, answers).includes(responder.id)
}

export function create(deps: Input): Host.Options {
  const { options, runs, workspaces, currentProvider, providerKeys, switchApprovals, memoryStore } = deps
  const { secrets, runSecrets, redactionValues } = deps
  const agentMaintainers = deps.maintainers
  const providerRecords = deps.providers
  const ephemeral = Redact.ephemeral((runID) => runSecrets.get(runID) ?? redactionValues())

  /** Why a run may no longer make tool calls: whoever gave it its authority no longer has it. */
  async function authorizeCall(run: Run.Info, approvedBy?: string): Promise<string | undefined> {
    const account = Engine.actingAlone(run)
    if (account) {
      const principal = await options.activeUser?.(account)
      if (options.activeUser && !principal) return "The agent's account is no longer active."
      if (!workspaces.memberOfAgent(run.agentID, account))
        return "The agent's account no longer belongs to its workspace."
    } else {
      const user = run.userID === undefined ? undefined : await options.activeUser?.(run.userID)
      if (options.activeUser && run.userID !== undefined) {
        if (!user) return "The user of this run is no longer active."
        const maintainers = agentMaintainers.get(run.agentID) ?? []
        if (user.role !== "admin" && !workspaces.memberOfAgent(run.agentID, run.userID))
          return "The user of this run no longer belongs to its workspace."
        if (run.snapshot?.target.kind === "draft") {
          if (user.role !== "admin" && !maintainers.includes(run.userID))
            return "The user of this run may no longer run this agent's draft."
          const refusal = deps.draftRefusal(run.pins ?? [], { id: run.userID, role: user.role })
          if (refusal !== undefined) return refusal
        }
      }
    }
    if (run.principalID && approvedBy === run.principalID) return "An agent's account never approves."
    if (options.activeUser && approvedBy !== undefined) {
      const approver = await options.activeUser(approvedBy)
      const answers = run.principalID ? deps.answersFor?.(run.agentID) : undefined
      if (!mayAnswer(run, { id: approvedBy, admin: approver?.role === "admin" }, answers))
        return "The person who approved this call may no longer approve it."
    }
    const stopped = deps.agentRefusal?.(run.agentID) ?? deps.releaseRefusal?.(run.agentID, run.snapshot?.target)
    if (stopped) return stopped
    return deps.runRefusal(run)
  }

  return {
    currentProvider,
    gate: deps.gate,
    guards: deps.guards,
    store: runs,
    authorize: authorizeCall,
    readableKnowledge: deps.readableKnowledge,
    mayAnswer: (run, responder) =>
      mayAnswer(run, responder, run.principalID ? deps.answersFor?.(run.agentID) : undefined),
    ownedWait: (agentID) => !!deps.answersFor?.(agentID)?.ownerID,
    spendTeams: () => workspaces.allTeams(),
    ...(deps.startRefusal ? { agentRefusal: deps.startRefusal } : {}),
    ...(deps.delegates ? { delegates: deps.delegates } : {}),
    ...(deps.floor ? { floor: deps.floor } : {}),
    approveSwitch: async (input) =>
      ProviderSwitch.refusal({
        ...input,
        approvals: switchApprovals(),
        maxTokens:
          input.agent.maxOutputTokens ?? (input.agent as ReleasedAgent).release?.maxTokens ?? deps.settings().maxTokens,
      }),
    model: options.model,
    workspaceFiles: async (runID) => {
      const artifacts = options.native.artifacts
      if (!artifacts) return []
      const files = artifacts.listWorkspace ? await artifacts.listWorkspace(runID) : await artifacts.list(runID)
      return files.map((file) => ({
        filename: file.filename,
        ...(file.mediaType === undefined ? {} : { mediaType: file.mediaType }),
      }))
    },
    memory: async ({ agent, userID, runID, task, budgetChars, mode }) => {
      if (userID !== undefined && (await memoryStore.preferences(userID)).optedOut) return []
      const settings = agent.memory ?? Memory.DEFAULT_SETTINGS
      const sharedNamespace = Memory.sharedNamespace(agent.id)
      const shared =
        (settings.shared?.access ?? "none") === "none"
          ? []
          : await MemoryStore.recall(memoryStore, sharedNamespace, { task, budgetChars, mode })
      const used = shared.reduce((sum, entry) => sum + entry.text.length, 0)
      // Others read a project conversation, so what a person's private conversations taught stays out of it.
      const others = runID !== undefined && (await deps.sharedRun?.(runID))
      const personalNamespace = Memory.namespace(settings, {
        ...(userID === undefined || others ? {} : { userID }),
        agentID: agent.id,
      })
      const remaining = Math.max(0, budgetChars - used)
      const personal =
        personalNamespace && personalNamespace !== sharedNamespace
          ? await MemoryStore.recall(memoryStore, personalNamespace, { task, budgetChars: remaining, mode })
          : []
      return [
        ...shared.map((entry) => ({
          id: entry.id,
          text: Memory.promptText(entry),
          shared: true as const,
          pinned: entry.pinned,
        })),
        ...personal.map((entry) => ({ id: entry.id, text: Memory.promptText(entry), pinned: entry.pinned })),
      ]
    },
    settings: (agent?: Host.Choice): Host.Settings => {
      const stored = { ...deps.settings(), ...(agent as ReleasedAgent | undefined)?.release }
      const base = { ...stored, compaction: resolvedCompaction(stored.compaction) }
      const switched = (agent as Agent.Info | undefined)?.approvedSwitch
      const fallbacks = (switched?.alternatives ?? agent?.fallbacks ?? []).flatMap((fallback) => {
        const record = providerRecords.get(fallback.provider)
        const apiKey = providerKeys.get(fallback.provider)
        if (!record || apiKey === undefined) return []
        const price = record.info.pricing?.[fallback.model]
        return [
          {
            kind: record.info.kind,
            api: record.info.api,
            providerID: fallback.provider,
            model: fallback.model,
            capabilities: ModelCapabilities.of(record.info, fallback.model),
            apiKey,
            ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
            ...(price ? { price } : {}),
          },
        ]
      })
      if (!agent?.provider) return base
      const record = providerRecords.get(agent.provider)
      const apiKey = providerKeys.get(agent.provider)
      const model = agent.model ?? record?.info.models[0]
      if (!record || apiKey === undefined || model === undefined) return base
      const price = record.info.pricing?.[model]
      return {
        ...base,
        provider: {
          kind: record.info.kind,
          api: record.info.api,
          providerID: agent.provider,
          model,
          capabilities: ModelCapabilities.of(record.info, model),
          apiKey,
          ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
          ...(price ? { price } : {}),
        },
        ...(fallbacks.length ? { fallbacks } : {}),
        ...(switched ? { approvedSwitch: true } : {}),
      }
    },
    ...(options.attachments ? { attachments: options.attachments } : {}),
    // The run's own list also holds its connections' tokens, which the store redacts.
    knownSecrets: (runID) => [...(runSecrets.get(runID) ?? []), ...redactionValues()],
    secretsOf: async (userIDs) => {
      // A secret saved through another process counts too.
      await deps.refreshSecrets()
      return [...redactionValues(), ...userIDs.flatMap((userID) => secrets.valuesFor(userID))]
    },
    redactEphemeral: (runID, event) => ephemeral.redact(runID, event),
    flushEphemeral: (runID) => ephemeral.flush(runID),
  }

  /** The admin-chosen summary model, resolved only to the provider they named. Unset or unusable: the agent's model. */
  function resolvedCompaction(compaction: Settings.Info["compaction"]): Host.Settings["compaction"] {
    const { triggerTokens, keepRecent, model } = compaction
    const chosen = model === undefined ? undefined : modelSettings(model.provider, model.model)
    return {
      ...(triggerTokens === undefined ? {} : { triggerTokens }),
      keepRecent,
      ...(chosen ? { model: chosen } : {}),
    }
  }

  function modelSettings(providerID: string, model: string): Host.ModelSettings | undefined {
    const record = providerRecords.get(providerID)
    const apiKey = providerKeys.get(providerID)
    if (!record || apiKey === undefined) return undefined
    const price = record.info.pricing?.[model]
    return {
      kind: record.info.kind,
      api: record.info.api,
      providerID,
      model,
      capabilities: ModelCapabilities.of(record.info, model),
      apiKey,
      ...(record.info.baseUrl ? { baseURL: record.info.baseUrl } : {}),
      ...(price ? { price } : {}),
    }
  }
}
