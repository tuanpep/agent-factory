export * as Promotions from "./promotions"

import type { Session } from "@xone/contracts/session"
import { Guardrail } from "@xone/agent/guardrail"
import { Redact } from "@xone/agent/redact"
import type { Approval } from "@xone/contracts/approval"
import type { AgentRecord } from "@xone/contracts/agent-record"
import { AgentSpec } from "@xone/contracts/agent-spec"
import { AgentTest } from "@xone/contracts/agent-test"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Promotion } from "@xone/contracts/promotion"

import { Access } from "./access"
import { AgentRequestStore } from "./agent-request-store"
import { Hash } from "./hash"
import type { PersonalAgents } from "./personal-agents"
import { Revision } from "./revision"

type FieldError = AgentSpec.FieldError
type Row = AgentRequestStore.PromotionRecord

export type Result<T> = T | { errors: FieldError[] } | { conflict: { fields: FieldError[]; current: unknown } }

export interface Account {
  id: string
  name?: string
  email?: string
  disabled: boolean
  service?: boolean
}

export interface Input {
  store: AgentRequestStore.Store
  /** Seals of promoted agents, kept up to date here. */
  seals: Map<string, PersonalAgents.Seal>
  personal: Pick<PersonalAgents.Service, "owner" | "require">
  accounts: () => Promise<Account[]>
  hasTeam: (teamID: string) => boolean
  /** Whether this person builds in the agent's workspace. */
  builds: (agentID: string, actor: Auth.Actor) => boolean
  spec: (agentID: string) => AgentSpec.Info | undefined
  session: (sessionID: string) => Promise<Session.Info | undefined>
  /** What the person said in a conversation, oldest first. */
  said: (sessionID: string) => Promise<string[]>
  /** Whether everyone in the company may use this toolbox, or read this knowledge base. */
  sharedToolbox: (id: string) => boolean
  sharedKnowledge: (id: string) => boolean
  toolName: (kind: "toolbox" | "knowledge", id: string) => string
  /** Every secret value that could have reached this person's text. */
  secrets: (userID: string) => string[]
  /** The release this definition would publish, or why it cannot. */
  freeze: (spec: AgentSpec.Info) => { digest: string } | { errors: FieldError[] }
  /** What a definition can read and change. */
  abilities: (spec: AgentSpec.Info) => Promotion.Ability[]
  proposedTier: (spec: AgentSpec.Info) => AgentRecord.RiskTier
  nameTaken: (agentID: string, name: string) => boolean
  runCase: (spec: AgentSpec.Info, testCase: AgentTest.Case, model: AgentTest.Model) => Promise<Promotion.CaseResult>
  /** Makes the approved candidate the shared agent. Returns the version everyone sees first. */
  nextVersion: (agentID: string) => number
  apply: (input: {
    record: Row
    spec: AgentSpec.Info
    actor: Auth.Actor
    ownerID: string
    backupOwnerID: string | null
    riskTier: AgentRecord.RiskTier
    budget: Promotion.Budget | null
    reviewDue: string | null
    note: string | null
    contributors: string[]
  }) => Promise<void | { errors: FieldError[] }>
  /** Tells the creator where their request stands. */
  notify: (record: AgentRequestStore.Record) => Promise<void>
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  recordConfig: (
    type: Audit.ConfigType,
    actor: string | null,
    target: string,
    version: number | null,
    hash: string | null,
    contributors?: string[],
  ) => Promise<unknown>
}

const REMOVED = "removed"
const STORED_ID = /^[a-z]{2,4}_[0-9a-f]{8}-[0-9a-f-]{27}$/
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
/** Two or more capitalised words in a row, which is how a person's name usually reads. */
const NAMED = /\p{Lu}\p{Ll}+(?:[ \t]+\p{Lu}\p{Ll}+)+/gu
/** Words that open a sentence, so the capital before a name is not taken as part of it. */
const OPENERS = new RegExp(
  `^(?:(?:${(
    "The A An Please You Your Use Do Never Always When If For To In On At Be This That Each All No Ask Tell Email " +
    "Call Contact Send Copy Notify Message Escalate Check Reply Help Answer Find Write Read Review Forward Ping " +
    "Thank Dear Hi Hello With From And Or Where What How Is Are Can Could Would Should Give Show Make Let Also " +
    "Then Remind Update Create Prepare Follow Include Only Our My His Her Their"
  ).replaceAll(" ", "|")})[ \\t]+)+`,
  "u",
)

/** What cleaning a personal agent found. Its abilities are read from the definition when shown. */
type Found = Omit<Promotion.Preview, "abilities">

interface Cleaner {
  clean: (text: string, field: string, guess: boolean) => string
  flags: Promotion.Flag[]
}

/** Removes secrets, and everything that reads as personal unless its flag is in `keep`. */
function cleaner(known: { secrets: string[]; people: string[]; keep: ReadonlySet<string> }): Cleaner {
  const flags: Promotion.Flag[] = []
  function clean(text: string, field: string, guess: boolean) {
    const screened = Redact.text(text, known.secrets)
    const secretFree = screened.replace(/\b(?:sk|pk|ghp|xox[abp]|AKIA)[-_A-Za-z0-9]{12,}\b/g, "***")
    if (secretFree !== text) flags.push({ id: `${field}:secret`, kind: "secret", field, excerpt: "***", kept: false })
    const found: [Promotion.Flag["kind"], string][] = [
      ...[...secretFree.matchAll(EMAIL)].map((match): [Promotion.Flag["kind"], string] => ["email", match[0]]),
      ...[...Guardrail.piiMatches(secretFree, ["iban", "card", "national_id", "phone"]).values()]
        .flat()
        .map((value): [Promotion.Flag["kind"], string] => ["personal", value]),
      ...known.people
        .filter((person) => secretFree.toLowerCase().includes(person.toLowerCase()))
        .map((person): [Promotion.Flag["kind"], string] => ["name", person]),
      ...(guess
        ? [...secretFree.matchAll(NAMED)].flatMap((match): [Promotion.Flag["kind"], string][] => {
            const name = match[0].replace(OPENERS, "")
            return name.includes(" ") ? [["name", name]] : []
          })
        : []),
    ]
    // Longest first, so removing a part of a match never leaves the rest of it behind.
    return found
      .toSorted((a, b) => b[1].length - a[1].length)
      .reduce((current, [kind, value]) => {
        const pattern = new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi")
        if (!pattern.test(current)) return current
        const id = `${field}:${kind}:${Hash.sha256(value.toLowerCase()).slice(0, 12)}`
        const kept = known.keep.has(id)
        if (!flags.some((flag) => flag.id === id)) flags.push({ id, kind, field, excerpt: value, kept })
        return kept ? current : current.replace(pattern, REMOVED)
      }, secretFree)
  }
  return { clean, flags }
}

/** Cleans every string of a definition, except the IDs it refers to things by. */
function cleanValue(value: unknown, field: string, tidy: Cleaner["clean"]): unknown {
  if (typeof value === "string")
    return STORED_ID.test(value) ? value : tidy(value, field, field === "prompt" || field === "description")
  if (Array.isArray(value)) return value.map((item) => cleanValue(item, field, tidy))
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, cleanValue(item, field, tidy)]))
}

export function casesOf(cases: readonly AgentTest.CaseInput[], agentID: string): AgentTest.Case[] {
  const now = new Date().toISOString()
  return cases.map((entry) =>
    AgentTest.Case.parse({ ...entry, id: Id.create("agentTest"), agentID, createdAt: now, updatedAt: now }),
  )
}

export async function create(deps: Input) {
  const records = new Map<string, Row>()

  function remember(record: Row) {
    records.set(record.id, record)
    if (record.state === "approved" && record.data.sharedVersion !== undefined)
      deps.seals.set(record.agentID, {
        ownerID: record.requesterID,
        until: record.decidedAt!,
        sharedVersion: record.data.sharedVersion,
      })
    return record
  }

  async function load() {
    records.clear()
    deps.seals.clear()
    for (const record of await deps.store.list()) if (record.kind === "promotion") remember(record)
  }

  await load()

  const names = async () => new Map((await deps.accounts()).map((account) => [account.id, account.name ?? account.id]))

  const contributorsOf = (record: Row) => [
    ...new Set([record.requesterID, ...record.data.contributions.map((entry) => entry.userID as string)]),
  ]

  function sees(record: Row, actor: Auth.Actor) {
    return record.requesterID === actor.id || Access.canDecide(actor) || deps.builds(record.agentID, actor)
  }

  async function view(record: Row, actor: Auth.Actor): Promise<Promotion.Info> {
    const people = await names()
    const creator = actor.id === record.requesterID
    const { digest: _digest, sharedVersion: _version, ...data } = record.data
    const blocked = !Access.canDecide(actor)
      ? ("duty" as const)
      : contributorsOf(record).includes(actor.id)
        ? ("contributor" as const)
        : undefined
    return Promotion.Info.parse({
      ...data,
      // What was found, and the names of private things, are the creator's to see.
      flags: creator
        ? data.flags
        : data.flags.filter((flag) => flag.kept).map(({ excerpt: _excerpt, ...flag }) => flag),
      dropped: creator ? data.dropped : data.dropped.map(({ kind }) => ({ kind })),
      id: record.id,
      agentID: record.agentID,
      creatorID: record.requesterID,
      creatorName: people.get(record.requesterID) ?? record.requesterID,
      ownerName: people.get(data.ownerID) ?? data.ownerID,
      backupOwnerName: data.backupOwnerID ? (people.get(data.backupOwnerID) ?? data.backupOwnerID) : null,
      abilities: deps.abilities(data.candidate.spec),
      state: record.state,
      revision: record.revision,
      ready: ready(record),
      reviewerID: record.reviewerID,
      ...(blocked ? { blocked } : {}),
      createdAt: record.createdAt,
      decidedAt: record.decidedAt,
    })
  }

  function ready(record: Row) {
    const results = record.data.results
    return (
      !!results &&
      results.revision === record.revision &&
      results.cases.length > 0 &&
      results.cases.every((entry) => entry.status === "passed")
    )
  }

  /** What the new audience would not have access to. */
  function warningsOf(spec: AgentSpec.Info) {
    return [
      ...spec.tools.flatMap((ref) =>
        "toolbox" in ref && !deps.sharedToolbox(ref.toolbox)
          ? [`The toolbox '${deps.toolName("toolbox", ref.toolbox)}' is private.`]
          : [],
      ),
      ...(spec.knowledgeBases ?? []).flatMap((id) =>
        deps.sharedKnowledge(id) ? [] : [`The knowledge base '${deps.toolName("knowledge", id)}' is private.`],
      ),
    ]
  }

  async function build(
    agentID: string,
    raw: Promotion.RequestInput,
    actor: Auth.Actor,
  ): Promise<
    Result<{ input: ReturnType<typeof Promotion.RequestInput.parse>; preview: Found }> | undefined
  > {
    const spec = deps.spec(agentID)
    if (!spec || deps.personal.owner(agentID) !== actor.id) return undefined
    await deps.personal.require(actor.id, "submit")
    const parsed = Promotion.RequestInput.safeParse(raw)
    if (!parsed.success)
      return { errors: parsed.error.issues.map((issue) => ({ path: issue.path.map(String), message: issue.message })) }
    const input = parsed.data
    const accounts = await deps.accounts()
    const person = (id: string) => accounts.find((item) => item.id === id && !item.disabled && !item.service)
    const errors: FieldError[] = []
    if (!person(input.ownerID)) errors.push({ path: ["ownerID"], message: "Choose an active person" })
    if (input.backupOwnerID && (!person(input.backupOwnerID) || input.backupOwnerID === input.ownerID))
      errors.push({ path: ["backupOwnerID"], message: "Choose a different active person" })
    if (input.audience.kind === "team" && !deps.hasTeam(input.audience.teamID))
      errors.push({ path: ["audience", "teamID"], message: "No team has that ID" })
    const chats = await Promise.all(
      input.examples.map(async (example) => {
        const session = await deps.session(example.sessionID)
        if (!session || session.userID !== actor.id || session.agentID !== agentID) return undefined
        return { ...example, said: await deps.said(example.sessionID) }
      }),
    )
    chats.forEach((chat, index) => {
      if (!chat?.said.length) errors.push({ path: ["examples", index], message: "Choose one of your own chats" })
    })
    if (errors.length) return { errors }

    const tidy = cleaner({
      secrets: deps.secrets(actor.id),
      people: accounts.flatMap((item) => [item.name, item.email].filter((value): value is string => !!value?.trim())),
      keep: new Set(input.keep),
    })
    const dropped: Promotion.Dropped[] = [
      { kind: "conversations" },
      { kind: "memory" },
      { kind: "schedules" },
      { kind: "tests" },
      { kind: "versions" },
    ]
    const tools = spec.tools.flatMap((ref): AgentSpec.ToolRef[] => {
      if (!("toolbox" in ref)) return [ref]
      if (!deps.sharedToolbox(ref.toolbox)) {
        dropped.push({ kind: "toolbox", detail: deps.toolName("toolbox", ref.toolbox) })
        return []
      }
      if (!ref.auth) return [ref]
      dropped.push({ kind: "connections", detail: deps.toolName("toolbox", ref.toolbox) })
      const { auth: _auth, ...rest } = ref
      return [rest]
    })
    const knowledgeBases = (spec.knowledgeBases ?? []).filter((id) => {
      if (deps.sharedKnowledge(id)) return true
      dropped.push({ kind: "knowledge", detail: deps.toolName("knowledge", id) })
      return false
    })
    const { id, name: _name, tools: _tools, knowledgeBases: _bases, memory: _memory, ...rest } = spec
    const body = Object.fromEntries(
      Object.entries(rest).map(([field, value]) => [field, cleanValue(value, field, tidy.clean)]),
    )
    const name = tidy.clean(input.name, "name", false)
    const purpose = tidy.clean(input.purpose, "purpose", true)
    const candidate = AgentSpec.Info.parse({
      ...body,
      id,
      name,
      tools,
      knowledgeBases,
      memory: { scope: "none" },
    })
    const cases = chats.map((chat, index) => {
      const [first = "", ...turns] = chat!.task ? [chat!.task] : chat!.said
      const field = `example:${index}`
      return {
        name: tidy.clean(chat!.name ?? `Example ${index + 1}`, field, false),
        task: tidy.clean(first, field, true).slice(0, 4000),
        ...(turns.length
          ? {
              conversation: {
                type: "scripted" as const,
                turns: turns.slice(0, AgentTest.MAX_TURNS - 1).map((turn) => tidy.clean(turn, field, true)),
              },
            }
          : {}),
        assertions: [{ type: "finished_ok" as const }],
      }
    })
    return {
      input: { ...input, name, purpose },
      preview: {
        candidate: { spec: candidate, cases, riskTier: deps.proposedTier(candidate), budget: null },
        dropped,
        flags: tidy.flags,
        warnings: warningsOf(candidate),
      },
    }
  }

  async function preview(
    agentID: string,
    raw: Promotion.RequestInput,
    actor: Auth.Actor,
  ): Promise<Result<Promotion.Confirmation> | undefined> {
    const built = await build(agentID, raw, actor)
    if (!built || !("preview" in built)) return built
    const { candidate } = built.preview
    return { ...built.preview, abilities: deps.abilities(candidate.spec), digest: Hash.sha256(candidate) }
  }

  async function submit(
    agentID: string,
    raw: Promotion.RequestInput,
    actor: Auth.Actor,
  ): Promise<Result<Promotion.Info> | undefined> {
    const built = await build(agentID, raw, actor)
    if (!built || !("preview" in built)) return built
    const { input, preview: found } = built
    if (input.digest && input.digest !== Hash.sha256(found.candidate))
      return {
        conflict: {
          fields: [{ path: ["digest"], message: "What would be shared changed since you looked. Look again." }],
          current: undefined,
        },
      }
    const open = [...records.values()].find(
      (record) => record.agentID === agentID && AgentRequestStore.OPEN.includes(record.state),
    )
    if (open && (open.state !== "changes" || open.requesterID !== actor.id))
      return { errors: [{ path: ["agentID"], message: "This agent is already waiting for a decision" }] }
    const frozen = deps.freeze(found.candidate.spec)
    if ("errors" in frozen) return frozen
    const data: Row["data"] = {
      audience: input.audience,
      ownerID: input.ownerID,
      backupOwnerID: input.backupOwnerID,
      name: input.name,
      purpose: input.purpose,
      ...found,
      // A budget a builder set stays. Who contributed stays too, so they still cannot approve it.
      candidate: { ...found.candidate, budget: open?.data.candidate.budget ?? null },
      contributions: open?.data.contributions ?? [],
      results: null,
      note: null,
      digest: frozen.digest,
    }
    const record: Row = open
      ? { ...open, state: "pending", reviewerID: null, decidedAt: null, data }
      : {
          id: Id.create("promotion"),
          kind: "promotion",
          agentID,
          requesterID: actor.id,
          state: "pending",
          revision: 1,
          reviewerID: null,
          createdAt: new Date().toISOString(),
          decidedAt: null,
          data,
        }
    // Answering asked changes keeps the request, its ID and its history.
    const saved = open ? await save(record) : await insert(record)
    if ("errors" in saved || "conflict" in saved) return saved
    await deps.recordConfig(
      "config.agent.promotion_requested",
      actor.id,
      agentID,
      saved.revision,
      Hash.sha256(data.candidate),
    )
    await deps.notify(saved)
    return view(saved, actor)
  }

  async function insert(record: Row): Promise<Row | { errors: FieldError[] }> {
    try {
      await deps.store.insert(record)
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      return { errors: [{ path: ["agentID"], message: "This agent is already waiting for a decision" }] }
    }
    return remember(record)
  }

  async function save(record: Row): Promise<Row | { conflict: { fields: FieldError[]; current: unknown } }> {
    try {
      return remember((await deps.store.save(record, record.revision)) as Row)
    } catch (cause) {
      if (!(cause instanceof Revision.ConflictError)) throw cause
      await load()
      return {
        conflict: { fields: [{ path: ["expectedRevision"], message: cause.message }], current: undefined },
      }
    }
  }

  const stale = (record: Row) => ({
    conflict: {
      fields: [{ path: ["expectedRevision"], message: "The candidate changed; reload and look again." }],
      current: { revision: record.revision },
    },
  })

  const closed = (record: Row) => ({
    errors: [{ path: ["state"], message: `This request is already ${record.state}` }],
  })

  async function update(
    id: string,
    raw: Promotion.UpdateInput,
    actor: Auth.Actor,
  ): Promise<Result<Promotion.Info> | undefined> {
    const record = records.get(id)
    if (!record || !sees(record, actor)) return undefined
    if (!deps.builds(record.agentID, actor)) throw new Access.ForbiddenError("Only a builder may change a candidate")
    if (!AgentRequestStore.OPEN.includes(record.state)) return closed(record)
    const input = Promotion.UpdateInput.parse(raw)
    if (input.expectedRevision !== record.revision) return stale(record)
    const { expectedRevision: _expected, riskTier, budget, cases, ...fields } = input
    const changed = Object.keys(fields)
    const spec = AgentSpec.Info.parse({ ...record.data.candidate.spec, ...fields })
    const frozen = deps.freeze(spec)
    if ("errors" in frozen) return frozen
    const name = (await names()).get(actor.id) ?? actor.name
    const saved = await save({
      ...record,
      state: "pending",
      data: {
        ...record.data,
        candidate: {
          spec,
          cases: cases ?? record.data.candidate.cases,
          riskTier: riskTier ?? record.data.candidate.riskTier,
          budget: budget === undefined ? record.data.candidate.budget : budget,
        },
        digest: frozen.digest,
        warnings: warningsOf(spec),
        contributions: [
          ...record.data.contributions,
          {
            userID: actor.id,
            name,
            at: new Date().toISOString(),
            fields: [
              ...changed,
              ...(cases ? ["cases"] : []),
              ...(riskTier ? ["riskTier"] : []),
              ...(budget === undefined ? [] : ["budget"]),
            ],
          },
        ],
      },
    })
    if ("conflict" in saved) return saved
    await deps.recordConfig(
      "config.agent.promotion_changed",
      actor.id,
      record.agentID,
      saved.revision,
      Hash.sha256(saved.data.candidate),
    )
    return view(saved, actor)
  }

  async function test(
    id: string,
    raw: Promotion.TestInput,
    actor: Auth.Actor,
  ): Promise<Result<Promotion.Info> | undefined> {
    const record = records.get(id)
    if (!record || !sees(record, actor)) return undefined
    if (!deps.builds(record.agentID, actor)) throw new Access.ForbiddenError("Only a builder may test a candidate")
    if (!AgentRequestStore.OPEN.includes(record.state)) return closed(record)
    const { model } = Promotion.TestInput.parse(raw)
    const { spec, cases } = record.data.candidate
    if (!cases.length) return { errors: [{ path: ["cases"], message: "Add a test case first" }] }
    const results: Promotion.CaseResult[] = []
    // One at a time: test runs share a queue.
    for (const testCase of casesOf(cases, record.agentID)) results.push(await deps.runCase(spec, testCase, model))
    return deps.serialize(async () => {
      const current = records.get(id)!
      if (current.revision !== record.revision) return stale(current)
      const saved = await save({
        ...current,
        data: {
          ...current.data,
          results: { revision: current.revision + 1, at: new Date().toISOString(), cases: results },
        },
      })
      return "conflict" in saved ? saved : view(saved, actor)
    })
  }

  async function withdraw(id: string, actor: Auth.Actor): Promise<Result<Promotion.Info> | undefined> {
    const record = records.get(id)
    if (!record || !sees(record, actor)) return undefined
    if (record.requesterID !== actor.id) throw new Access.ForbiddenError("Only its creator may withdraw this request")
    if (!AgentRequestStore.OPEN.includes(record.state)) return closed(record)
    const saved = await save({ ...record, state: "withdrawn", decidedAt: new Date().toISOString() })
    if ("conflict" in saved) return saved
    await deps.recordConfig("config.agent.promotion_withdrawn", actor.id, record.agentID, saved.revision, null)
    await deps.notify(saved)
    return view(saved, actor)
  }

  async function decide(
    id: string,
    raw: Promotion.DecisionInput,
    actor: Auth.Actor,
  ): Promise<Result<Promotion.Info> | undefined> {
    const record = records.get(id)
    if (!record) {
      Access.requireDecide(actor)
      return undefined
    }
    if (!sees(record, actor)) return undefined
    Access.requireDecide(actor)
    const input = Promotion.DecisionInput.parse(raw)
    if (!AgentRequestStore.OPEN.includes(record.state)) return closed(record)
    if (input.expectedRevision !== record.revision) return stale(record)
    const contributors = contributorsOf(record)
    const decided = { reviewerID: actor.id, decidedAt: new Date().toISOString() }
    if (input.decision !== "approve") {
      if (!input.note) return { errors: [{ path: ["note"], message: "Say why" }] }
      const state = input.decision === "changes" ? ("changes" as const) : ("rejected" as const)
      const saved = await save({ ...record, ...decided, state, data: { ...record.data, note: input.note } })
      if ("conflict" in saved) return saved
      await deps.recordConfig(
        state === "changes" ? "config.agent.promotion_changes_asked" : "config.agent.promotion_rejected",
        actor.id,
        record.agentID,
        saved.revision,
        null,
      )
      await deps.notify(saved)
      return view(saved, actor)
    }

    if (contributors.includes(actor.id)) {
      await deps.recordConfig(
        "config.agent.promotion_refused",
        actor.id,
        record.agentID,
        record.revision,
        null,
        contributors,
      )
      throw new Access.ForbiddenError("You contributed to this agent, so another person has to approve it")
    }
    if (record.state !== "pending")
      return { errors: [{ path: ["state"], message: "Changes were asked for and have not been made" }] }
    if (!ready(record))
      return { errors: [{ path: ["results"], message: "Every test case must pass on this version first" }] }
    const name = input.name ?? record.data.name
    if (deps.nameTaken(record.agentID, name))
      return { errors: [{ path: ["name"], message: `An agent named '${name}' already exists. Choose another.` }] }
    const ownerID = input.ownerID ?? record.data.ownerID
    const backupOwnerID = input.backupOwnerID === undefined ? record.data.backupOwnerID : input.backupOwnerID
    const active = new Set(
      (await deps.accounts()).filter((item) => !item.disabled && !item.service).map((item) => item.id),
    )
    if (!active.has(ownerID)) return { errors: [{ path: ["ownerID"], message: "Choose an active person" }] }
    if (backupOwnerID && (!active.has(backupOwnerID) || backupOwnerID === ownerID))
      return { errors: [{ path: ["backupOwnerID"], message: "Choose a different active person" }] }
    const riskTier = input.riskTier ?? record.data.candidate.riskTier
    if (!riskTier) return { errors: [{ path: ["riskTier"], message: "Choose a tier" }] }
    const budget = input.budget === undefined ? record.data.candidate.budget : input.budget
    const frozen = deps.freeze(record.data.candidate.spec)
    if ("errors" in frozen) return frozen
    if (frozen.digest !== record.data.digest)
      return {
        errors: [
          { path: ["candidate"], message: "Something the agent uses changed. Save the candidate and test again." },
        ],
      }

    // The claim is the one decision: a second approver finds the request already decided.
    const claimed = await save({
      ...record,
      ...decided,
      state: "approved",
      data: {
        ...record.data,
        name,
        ownerID,
        backupOwnerID,
        note: input.note ?? null,
        sharedVersion: deps.nextVersion(record.agentID),
      },
    })
    if ("conflict" in claimed) return claimed
    const release = async (failure?: unknown) => {
      deps.seals.delete(record.agentID)
      await save({
        ...claimed,
        state: "pending",
        reviewerID: null,
        decidedAt: null,
        data: record.data,
      })
      if (failure) throw failure
    }
    const applied = await deps
      .apply({
        record: claimed,
        spec: { ...record.data.candidate.spec, name },
        actor,
        ownerID,
        backupOwnerID,
        riskTier,
        budget,
        reviewDue: input.reviewDue ?? null,
        note: input.note ?? null,
        contributors,
      })
      .catch(release)
    if (applied && "errors" in applied) {
      await release()
      return applied
    }
    await deps.recordConfig(
      "config.agent.promotion_approved",
      actor.id,
      record.agentID,
      claimed.data.sharedVersion!,
      Hash.sha256(record.data.candidate),
      contributors,
    )
    await deps.notify(claimed)
    return view(records.get(id)!, actor)
  }

  /** The approval queue's line for each promotion. */
  function items(personName: (userID: string) => string): Approval.Item[] {
    return [...records.values()]
      .filter((record) => record.state !== "withdrawn" && record.state !== "changes")
      .map((record) => ({
        id: record.id,
        kind: "promotion" as const,
        subjectID: record.agentID,
        subjectName: record.data.name,
        version: record.revision,
        hash: record.data.digest,
        submitterID: record.requesterID as Approval.Item["submitterID"],
        submitterName: personName(record.requesterID),
        state: record.state === "approved" ? "approved" : record.state === "rejected" ? "rejected" : "pending",
        note: record.data.purpose,
        decisionNote: record.data.note,
        reviewerID: record.reviewerID as Approval.Item["reviewerID"],
        reviewerName: record.reviewerID ? personName(record.reviewerID) : null,
        publishedVersion: record.data.sharedVersion ?? null,
        createdAt: record.createdAt,
        decidedAt: record.decidedAt,
        contributors: contributorsOf(record),
      }))
  }

  return {
    load,
    items,
    all: () => [...records.values()],
    preview,
    submit: (agentID: string, input: Promotion.RequestInput, actor: Auth.Actor) =>
      deps.serialize(() => submit(agentID, input, actor)),
    list: async (actor: Auth.Actor) =>
      Promise.all(
        [...records.values()]
          .filter((record) => sees(record, actor))
          .toSorted((a, b) => b.id.localeCompare(a.id))
          .map((record) => view(record, actor)),
      ),
    get: async (id: string, actor: Auth.Actor) => {
      const record = records.get(id)
      return record && sees(record, actor) ? view(record, actor) : undefined
    },
    update: (id: string, input: Promotion.UpdateInput, actor: Auth.Actor) =>
      deps.serialize(() => update(id, input, actor)),
    // Outside the write queue while the cases run.
    test,
    withdraw: (id: string, actor: Auth.Actor) => deps.serialize(() => withdraw(id, actor)),
    decide: (id: string, input: Promotion.DecisionInput, actor: Auth.Actor) =>
      deps.serialize(() => decide(id, input, actor)),
  }
}

export type Service = Awaited<ReturnType<typeof create>>
