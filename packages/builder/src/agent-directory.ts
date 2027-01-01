export * as AgentDirectory from "./agent-directory"

import type { Agent } from "@xone/agent/agent"
import type { Tool } from "@xone/agent/tool"
import type { AgentDirectory as CardContract } from "@xone/contracts/agent-directory"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"

import type { Access } from "./access"
import { Governance } from "./governance"

const OPEN = new Set<AgentRecord.State>(["active", "probation"])

/** Cards for published agents this person may run, or listed agents they may see and request. Hidden agents never appear. */
export async function list(input: {
  agents: Agent.Info[]
  spec(agentID: string): AgentSpec.Info | undefined
  published(agentID: string): boolean
  record(agentID: string): AgentRecord.Info | undefined
  mayUse(agentID: string, actor: Auth.Actor): boolean
  maySee(agentID: string, actor: Auth.Actor): boolean
  openRequestID(agentID: string, actor: Auth.Actor): string | undefined
  canRequest(agentID: string, actor: Auth.Actor): boolean
  mayUseToolbox(toolboxID: string, actor: Access.Person): boolean
  accounts(): Promise<{ id: string; name: string }[]>
  featured: readonly string[]
  query: string | undefined
  actor: Auth.Actor
}): Promise<CardContract.Card[]> {
  const people = new Map((await input.accounts()).map((account) => [account.id, account.name]))
  const featured = new Set(input.featured)
  const needle = input.query?.trim().toLowerCase() ?? ""
  return input.agents
    .flatMap((agent) => {
      const record = input.record(agent.id)
      const spec = input.spec(agent.id)
      if (!record || !spec || !input.published(agent.id) || !OPEN.has(record.state)) return []
      if (!input.maySee(agent.id, input.actor)) return []
      const card = {
        ...describe(agent, spec, record, people, input),
        featured: featured.has(agent.id),
        usable: input.mayUse(agent.id, input.actor),
        openRequestID: input.openRequestID(agent.id, input.actor) ?? null,
        canRequest: input.canRequest(agent.id, input.actor),
      }
      if (needle && !matches(card, needle)) return []
      return [card]
    })
    .sort((left, right) => left.name.localeCompare(right.name))
}

function describe(
  agent: Agent.Info,
  spec: AgentSpec.Info,
  record: AgentRecord.Info,
  people: Map<string, string>,
  input: {
    spec(agentID: string): AgentSpec.Info | undefined
    mayUseToolbox(toolboxID: string, actor: Access.Person): boolean
    actor: Auth.Actor
  },
): CardContract.Card {
  const reads: string[] = []
  const changes: string[] = []
  let category = "General"
  const reached = reach(agent)
  for (const tool of reached.flatMap((item) => [...item.tools, ...(item.deferred ?? [])])) {
    const open = !tool.pin?.toolboxID || input.mayUseToolbox(tool.pin.toolboxID, input.actor)
    if (open && tool.category && category === "General") category = tool.category
    const risk = Governance.riskOf(tool)
    const phrase = open ? visiblePhrase(tool, risk === "read") : hiddenPhrase(risk === "read")
    if (risk === "read") reads.push(phrase)
    else changes.push(phrase)
  }
  const refs = reached.flatMap((item) => (item === agent ? spec : input.spec(item.id))?.tools ?? [])
  const connections = refs.flatMap((ref) => {
    if (!("toolbox" in ref) || !ref.auth) return []
    const open = input.mayUseToolbox(ref.toolbox, input.actor)
    return Object.keys(ref.auth).map((authID) => (open ? `Connection ${authID}` : "A connection you cannot open"))
  })
  const examples = [record.purpose || spec.description || agent.description].filter((text) => text.length > 0)
  if (examples.length === 0) examples.push(`What can ${agent.name} help with?`)
  return {
    id: agent.id as CardContract.Card["id"],
    name: agent.name,
    purpose: record.purpose || spec.description || agent.description,
    description: spec.description || agent.description,
    ownerName: record.ownerID ? (people.get(record.ownerID) ?? null) : null,
    lastReviewedAt: record.lastReviewedAt,
    category,
    reads: unique(reads),
    changes: unique(changes),
    connections: unique(connections),
    examples,
    actsAs: record.actsAs,
    featured: false,
    usable: true,
    openRequestID: null,
    canRequest: false,
    accessNote:
      record.actsAs === "agent"
        ? "This agent uses its own access. It may see more than you can see on your own."
        : null,
  }
}

/** The agent and every subagent it may delegate to, each once: together they hold what it can read or change. */
function reach(agent: Agent.Info, seen = new Set<Agent.Info>()): Agent.Info[] {
  if (seen.has(agent)) return []
  seen.add(agent)
  return [agent, ...(agent.children ?? []).flatMap((child) => reach(child, seen))]
}

function visiblePhrase(tool: Tool.Info, read: boolean) {
  const text = tool.description.trim()
  if (text) return text
  return read ? `Read with ${tool.name}` : `Change something with ${tool.name}`
}

function hiddenPhrase(read: boolean) {
  return read ? "Reads information through a tool you cannot open" : "Changes something through a tool you cannot open"
}

function matches(card: CardContract.Card, needle: string) {
  return [card.name, card.purpose, card.description, card.category].some((text) => text.toLowerCase().includes(needle))
}

function unique(values: string[]) {
  return [...new Set(values)]
}
