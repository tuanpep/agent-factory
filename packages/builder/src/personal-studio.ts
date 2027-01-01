export * as PersonalStudio from "./personal-studio"

import type { Agent } from "@xone/agent/agent"
import { PermissionPolicy } from "@xone/agent/permission/policy"
import type { Store } from "@xone/agent/store"
import { Tool } from "@xone/agent/tool"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { AgentSuggestion } from "@xone/contracts/agent-suggestion"
import type { Auth } from "@xone/contracts/auth"
import type { Knowledge } from "@xone/contracts/knowledge"
import type { PersonalAgent } from "@xone/contracts/personal-agent"
import type { Settings } from "@xone/contracts/settings"
import { Trigger } from "@xone/contracts/trigger"

import type { AgentRecords } from "./agent-records"
import type { AgentSuggestions } from "./agent-suggestion"
import type { Builder } from "./builder"
import type { Definitions } from "./domains/definitions"
import { PersonalAgents } from "./personal-agents"

const DAY = 86_400_000
/** Schedules one personal agent may have. */
const SCHEDULES = 10

type FieldError = AgentSpec.FieldError
type Errors = { errors: FieldError[] }

export interface Input {
  personal: PersonalAgents.Service
  definitions: Pick<
    Awaited<ReturnType<typeof Definitions.agents>>,
    "specs" | "specRevisions" | "personalOwners" | "agentVersionRecords"
  >
  agents: () => Pick<Builder.Info["agents"], "createPersonal" | "saveDraft" | "update" | "remove">
  suggestions: ReturnType<typeof AgentSuggestions.create>
  triggers: Builder.Info["personalTriggers"]
  records: Pick<AgentRecords.Service, "api" | "mark">
  compiled: (agentID: string) => Agent.Info | undefined
  runs: Pick<Store.Store, "listPage">
  warn: (ownerID: string, agentID: string, sourceID: string, at: string) => Promise<string>
  knowledgeBase: (id: string) => Knowledge.Info | undefined
  settings: () => Settings.Info
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
}

/** What a person does with their own agents. Every operation checks both their right and that the agent is theirs. */
export function create(deps: Input) {
  const { specs, specRevisions, personalOwners, agentVersionRecords } = deps.definitions
  const owned = (userID: string) =>
    [...personalOwners].flatMap(([agentID, owner]) => (owner === userID && specs.has(agentID) ? [agentID] : []))
  const trial = (agentID: string) => deps.records.api.get(agentID)?.trial === true
  const own = (agentID: string, actor: Auth.Actor) =>
    personalOwners.get(agentID) === actor.id ? specs.get(agentID) : undefined

  /** Refuses people with no right and nothing of their own. Losing the right keeps what they made within reach. */
  async function member(actor: Auth.Actor) {
    if (!owned(actor.id).length) await deps.personal.require(actor.id, "create")
  }

  const refusal = (path: string, message: string): Errors => ({ errors: [{ path: [path], message }] })

  /** The saved refs for what a person chose, holding only what they were offered. */
  function chosen(
    input: PersonalAgent.Input,
    actor: Auth.Actor,
  ): Errors | { tools: AgentSpec.ToolboxRef[]; knowledgeBases: PersonalAgent.Input["knowledgeBases"] } {
    const usable = deps.suggestions.usableResources(actor, true)
    const errors: FieldError[] = []
    const tools = input.tools.flatMap((choice, index): AgentSpec.ToolboxRef[] => {
      const box = usable.toolboxes.find((entry) => entry.toolbox === choice.toolbox)
      const offered = box?.operations.map((entry) => entry.operation) ?? []
      const wanted = choice.tools ?? offered
      if (!box || wanted.some((name) => !offered.includes(name))) {
        errors.push({ path: ["tools", index], message: "You cannot use that tool" })
        return []
      }
      return wanted.length ? [{ toolbox: box.toolbox, version: box.version, tools: wanted }] : []
    })
    for (const [index, id] of input.knowledgeBases.entries())
      if (!usable.knowledgeBases.some((base) => base.id === id))
        errors.push({ path: ["knowledgeBases", index], message: "You cannot use that knowledge base" })
    return errors.length ? { errors } : { tools, knowledgeBases: input.knowledgeBases }
  }

  /** Read from the compiled agent, so it is what a run gets and not what the form asked for. */
  function access(agentID: string, knowledgeBases: readonly string[]): PersonalAgent.Access {
    const agent = deps.compiled(agentID)
    return {
      tools: [...(agent?.tools ?? []), ...(agent?.deferred ?? [])]
        .filter(
          (tool) =>
            PermissionPolicy.evaluateAll(agent?.permission ?? {}, tool.name, [], Tool.effectOf(tool)) !== "deny",
        )
        .map((tool) => ({ name: tool.name, description: tool.description })),
      knowledgeBases: knowledgeBases.flatMap((id) => {
        const base = deps.knowledgeBase(id)
        return base ? [{ id: base.id, name: base.name }] : []
      }),
    }
  }

  function detail(agentID: string): PersonalAgent.Detail {
    const spec = specs.get(agentID)!
    return {
      id: spec.id as PersonalAgent.Detail["id"],
      name: spec.name,
      description: spec.description,
      prompt: spec.prompt ?? "",
      tools: spec.tools.flatMap((ref) =>
        "toolbox" in ref ? [{ toolbox: ref.toolbox, ...(ref.tools ? { tools: ref.tools } : {}) }] : [],
      ),
      knowledgeBases: (spec.knowledgeBases ?? []) as PersonalAgent.Detail["knowledgeBases"],
      trial: trial(agentID),
      access: access(agentID, spec.knowledgeBases ?? []),
    }
  }

  const mark = (agentID: string, patch: Parameters<AgentRecords.Service["mark"]>[1]) =>
    deps.serialize(() => deps.records.mark(agentID, patch))

  async function lastUsed(agentID: string) {
    const newest = (await deps.runs.listPage({ agentID, limit: 1 })).items[0]?.createdAt
    const edited = deps.records.api.get(agentID)?.lastUsedAt
    // The first 48 bits of a UUIDv7 are when it was made.
    const made = parseInt(agentID.split("_")[1]!.replaceAll("-", "").slice(0, 12), 16)
    return Math.max(made, ...[newest, edited].flatMap((at) => (at ? [Date.parse(at)] : [])))
  }

  const removesAt = (used: number, warnedAt: string) => {
    const { unusedDays, warningDays } = deps.settings().personalAgents
    return Math.max(used + unusedDays * DAY, Date.parse(warnedAt) + warningDays * DAY)
  }

  /** The schedule a stored trigger describes, when it is one this form can show. */
  function scheduleOf(trigger: Trigger.Info): PersonalAgent.Schedule[] {
    const found = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6])$/.exec(trigger.schedule ?? "")
    if (trigger.kind !== "cron" || !found) return []
    const [, minute, hour, weekday] = found
    const timeZone = trigger.timeZone ?? "UTC"
    const nextRunAt = trigger.enabled ? Trigger.nextRun(trigger.schedule!, new Date(), timeZone) : undefined
    return [
      {
        id: trigger.id,
        frequency: weekday === "*" ? "daily" : "weekly",
        time: `${hour!.padStart(2, "0")}:${minute!.padStart(2, "0")}`,
        ...(weekday === "*" ? {} : { weekday: Number(weekday) }),
        timeZone,
        task: trigger.taskTemplate ?? "",
        enabled: trigger.enabled,
        ...(nextRunAt ? { nextRunAt } : {}),
      },
    ]
  }

  function triggerInput(input: PersonalAgent.ScheduleInput, actor: Auth.Actor): Trigger.CreateInput {
    const [hour, minute] = input.time.split(":").map(Number)
    return {
      kind: "cron",
      schedule: `${minute} ${hour} * * ${input.frequency === "weekly" ? input.weekday : "*"}`,
      timeZone: input.timeZone,
      taskTemplate: input.task,
      runAs: actor.id,
      enabled: input.enabled,
    }
  }

  function savedSchedule(saved: Builder.SavedTrigger): PersonalAgent.Schedule | Errors {
    if ("errors" in saved) return { errors: saved.errors }
    if ("conflict" in saved) return { errors: saved.conflict.fields }
    return scheduleOf(saved.trigger)[0]!
  }

  return {
    trial,
    /** The actor's kept agents as list entries, so they can be talked to without ever being published. */
    summaries: (actor: Auth.Actor) =>
      owned(actor.id)
        .filter((agentID) => !trial(agentID))
        .map((agentID) => {
          const { id, name, description, mode, model, tools } = specs.get(agentID)!
          return {
            id,
            name,
            description,
            mode,
            model: model ?? "",
            tools: tools.map((ref) => ("toolbox" in ref ? ref.toolbox : ref.mcp)),
          }
        }),
    resources: async (actor: Auth.Actor): Promise<PersonalAgent.Resources> => {
      await deps.personal.require(actor.id, "create")
      const usable = deps.suggestions.usableResources(actor, true)
      return {
        toolboxes: usable.toolboxes.map(({ toolbox, name, operations }) => ({
          toolbox,
          name,
          operations: operations.map(({ operation, tool, description }) => ({ operation, tool, description })),
        })),
        knowledgeBases: usable.knowledgeBases,
      }
    },
    suggest: async (input: PersonalAgent.SuggestInput, actor: Auth.Actor): Promise<AgentSuggestion.Info | Errors> => {
      await deps.personal.require(actor.id, "create")
      // Asking again starts over, and a forgotten trial must not take the name.
      for (const agentID of owned(actor.id).filter(trial)) await deps.agents().remove(agentID, actor)
      return deps.suggestions.suggestAgent({ description: input.description }, actor, true)
    },
    list: async (actor: Auth.Actor): Promise<PersonalAgent.Summary[]> => {
      await member(actor)
      return owned(actor.id)
        .filter((agentID) => !trial(agentID))
        .map((agentID) => {
          const { name, description } = specs.get(agentID)!
          return { id: agentID as PersonalAgent.Summary["id"], name, description }
        })
        .toSorted((a, b) => a.name.localeCompare(b.name))
    },
    get: async (agentID: string, actor: Auth.Actor) => {
      await member(actor)
      return own(agentID, actor) && detail(agentID)
    },
    create: async (input: PersonalAgent.Input, actor: Auth.Actor): Promise<PersonalAgent.Detail | Errors> => {
      await deps.personal.require(actor.id, "create")
      const picked = chosen(input, actor)
      if ("errors" in picked) return picked
      // One agent is tried at a time.
      if (input.trial) for (const agentID of owned(actor.id).filter(trial)) await deps.agents().remove(agentID, actor)
      const { trial: trying, ...fields } = input
      const saved = await deps
        .agents()
        .createPersonal(AgentSpec.Input.parse({ ...fields, ...picked }), actor, { trial: trying })
      if ("conflict" in saved) return { errors: saved.conflict.fields }
      return "errors" in saved ? saved : detail(saved.spec.id)
    },
    update: async (
      agentID: string,
      input: PersonalAgent.Input,
      actor: Auth.Actor,
    ): Promise<PersonalAgent.Detail | Errors | undefined> => {
      await member(actor)
      const current = own(agentID, actor)
      if (!current) return undefined
      const keeping = trial(agentID) && !input.trial
      if (keeping) {
        await deps.personal.require(actor.id, "create")
        const full = PersonalAgents.limitRefusal(
          personalOwners,
          actor.id,
          deps.settings().personalAgents.maxPerPerson,
          (id) => specs.has(id) && !trial(id),
        )
        if (full) return refusal("name", full)
      }
      const picked = chosen(input, actor)
      if ("errors" in picked) return picked
      const { trial: trying, ...fields } = input
      const next = { ...current, ...fields, ...picked }
      // A published agent runs its version, so an edit has to be published to take effect.
      const saved = agentVersionRecords.get(agentID)?.length
        ? await deps.agents().update(agentID, next, actor)
        : await deps.agents().saveDraft(agentID, { ...next, expectedRevision: specRevisions.get(agentID)! }, actor)
      if (!saved) return undefined
      if ("conflict" in saved) return { errors: saved.conflict.fields }
      if ("errors" in saved) return saved
      // Only a trial becomes kept; a kept agent never turns back into one.
      await mark(agentID, { ...(keeping ? { trial: false } : {}), lastUsedAt: new Date().toISOString() })
      return detail(agentID)
    },
    remove: async (agentID: string, actor: Auth.Actor) => {
      await member(actor)
      if (!own(agentID, actor)) return false
      return deps.agents().remove(agentID, actor)
    },
    schedules: async (agentID: string, actor: Auth.Actor) => {
      await member(actor)
      if (!own(agentID, actor)) return undefined
      return (await deps.triggers.list(agentID, actor)).flatMap(scheduleOf)
    },
    createSchedule: async (agentID: string, input: PersonalAgent.ScheduleInput, actor: Auth.Actor) => {
      await member(actor)
      if (!own(agentID, actor)) return undefined
      if (input.enabled) await deps.personal.require(actor.id, "schedule")
      if (trial(agentID)) return refusal("task", "Save the agent before scheduling it")
      if ((await deps.triggers.list(agentID, actor)).length >= SCHEDULES)
        return refusal("task", `An agent can have ${SCHEDULES} schedules`)
      return savedSchedule(await deps.triggers.create(agentID, triggerInput(input, actor), actor))
    },
    updateSchedule: async (
      agentID: string,
      triggerID: string,
      input: PersonalAgent.ScheduleInput,
      actor: Auth.Actor,
    ) => {
      await member(actor)
      if (!own(agentID, actor)) return undefined
      // Pausing needs no right, so an owner can always stop their schedule.
      if (input.enabled) await deps.personal.require(actor.id, "schedule")
      const saved = await deps.triggers.update(agentID, triggerID, triggerInput(input, actor), actor)
      return saved && savedSchedule(saved)
    },
    removeSchedule: async (agentID: string, triggerID: string, actor: Auth.Actor) => {
      await member(actor)
      return own(agentID, actor) ? deps.triggers.remove(agentID, triggerID, actor) : false
    },
    /** The agent an expiry warning is about, unless it was used or removed since. */
    expiry: async (sourceID: string, warnedAt: string) => {
      const [agentID = "", used] = sourceID.split("@")
      const spec = specs.get(agentID)
      if (!spec || Number(used) !== (await lastUsed(agentID))) return undefined
      return { name: spec.name, expiresAt: new Date(removesAt(Number(used), warnedAt)).toISOString() }
    },
    /** Warns the owners of agents nobody uses, and removes those whose warning ran out, and forgotten trials. */
    sweep: async (now = new Date()) => {
      const { unusedDays, warningDays } = deps.settings().personalAgents
      const removed: string[] = []
      for (const [agentID, owner] of [...personalOwners]) {
        if (!specs.has(agentID)) continue
        const used = await lastUsed(agentID)
        const idle = now.getTime() - used
        if (!trial(agentID)) {
          if (idle < (unusedDays - warningDays) * DAY) continue
          const warnedAt = await deps.warn(owner, agentID, `${agentID}@${used}`, now.toISOString())
          if (now.getTime() < removesAt(used, warnedAt)) continue
        } else if (idle < DAY) continue
        await deps.agents().remove(agentID)
        removed.push(agentID)
      }
      return { removed }
    },
  }
}

export type Service = ReturnType<typeof create>
