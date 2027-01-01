export * as Inbox from "./inbox"

import type { Engine } from "@xone/agent/engine"
import type { Store as RunStore } from "@xone/agent/store"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Inbox as InboxContract } from "@xone/contracts/inbox"
import type { Run } from "@xone/contracts/run"
import type { Wait } from "@xone/contracts/wait"

import { Access } from "./access"
import type { AccessRequestStore } from "./access-request-store"
import type { InboxStore } from "./inbox-store"
import type { SpendReport } from "./spend"
import { RunHost } from "./run-host"

export interface Input {
  store: InboxStore.Store
  runs: RunStore.Store
  engine: () => Engine.Engine
  answersFor: (agentID: string) => RunHost.Answers
  /** Whether a run's conversation is still this person's to read, which leaving a project ends. */
  readable?: (run: Run.Info, actor: Auth.Actor) => Promise<boolean>
  access?: {
    list: () => AccessRequestStore.Record[]
    grantors: (record: AccessRequestStore.Record) => Promise<string[]>
    view: (
      record: AccessRequestStore.Record,
      actor: Auth.Actor,
    ) => Promise<
      | {
          id: string
          agentID: string
          agentName: string
          requesterName: string
          reason: string
          need: "use" | "tool" | "knowledge"
          state: "pending" | "approved" | "declined"
          decisionNote: string | null
        }
      | undefined
    >
    agentName: (agentID: string) => string | undefined
  }
  /** Promotions and requests for new agents, which their requester follows here. */
  requests?: () => {
    id: string
    kind: "promotion" | "hiring"
    requesterID: string
    name: string
    state: "pending" | "changes" | "approved" | "rejected" | "withdrawn"
    note: string | null
    agentID?: string
  }[]
  /** Spending limits close to being reached, and who is told of each. */
  spendWarnings?: () => Promise<SpendReport.Warning[]>
  /** The personal agent a warning is about, while it still stands. */
  expiry?: (sourceID: string, warnedAt: string) => Promise<{ name: string; expiresAt: string } | undefined>
  now?: () => number
}

/** How long spending warnings read for the inbox are reused. */
const WARNINGS_HELD_MS = 30_000

const WAITING: InboxContract.Kind[] = ["approval", "question", "connection", "review", "external", "access", "spend"]

export function create(deps: Input) {
  const now = deps.now ?? Date.now

  function responderOf(actor: Auth.Actor): Engine.Responder {
    return { id: actor.id, admin: Access.isAdmin(actor) }
  }

  function recipientsOf(run: Run.Info) {
    return RunHost.recipients(run, run.principalID ? deps.answersFor(run.agentID) : undefined)
  }

  async function ensure(recipientID: string, item: Omit<InboxStore.Item, "id" | "recipientID" | "createdAt">) {
    const existing = await deps.store.find(recipientID, item.sourceKind, item.sourceID)
    if (existing) return existing
    return deps.store
      .insert({ ...item, id: Id.create("inbox"), recipientID, createdAt: new Date(now()).toISOString() })
      .catch(async (cause: unknown) => {
        // Reading the inbox and a run's events offer the same item at once; the store keeps the first.
        const held = await deps.store.find(recipientID, item.sourceKind, item.sourceID)
        if (held) return held
        throw cause
      })
  }

  async function offerWait(wait: Wait.Info) {
    const run = await deps.runs.get(wait.runID)
    if (!run) return
    const open = wait.status === "pending" && Date.parse(wait.expiresAt) > now()
    if (!open) {
      await deps.store.closeSource("wait", wait.id, new Date(now()).toISOString())
      return
    }
    const kind = wait.kind
    await Promise.all(
      recipientsOf(run).map((recipientID) =>
        ensure(recipientID, {
          kind,
          sourceKind: "wait",
          sourceID: wait.id,
          runID: run.id,
          ...(run.sessionID ? { sessionID: run.sessionID } : {}),
          agentID: run.agentID,
        }),
      ),
    )
  }

  async function offerResult(run: Run.Info) {
    // The person who asked an app to act is looking at its answer.
    if (run.status === "running" || run.parentRunID || run.origin?.kind === "app") return
    const people = run.userID ? [run.userID] : recipientsOf(run)
    await Promise.all(
      people.map((recipientID) =>
        ensure(recipientID, {
          kind: "result",
          sourceKind: "run",
          sourceID: run.id,
          runID: run.id,
          ...(run.sessionID ? { sessionID: run.sessionID } : {}),
          agentID: run.agentID,
        }),
      ),
    )
  }

  async function offerAccess(record: AccessRequestStore.Record) {
    if (!deps.access) return
    if (record.state !== "pending") {
      await deps.store.closeSource("access", record.id, record.decidedAt ?? new Date(now()).toISOString())
      const held = (await deps.store.list(record.requesterID)).find(
        (item) => item.sourceKind === "access" && item.sourceID === record.id && item.kind === "result",
      )
      if (!held)
        await ensure(record.requesterID, {
          kind: "result",
          sourceKind: "access",
          sourceID: record.id,
          agentID: record.agentID,
        })
      return
    }
    const grantors = await deps.access.grantors(record)
    await Promise.all(
      grantors.map((recipientID) =>
        ensure(recipientID, {
          kind: "access",
          sourceKind: "access",
          sourceID: record.id,
          agentID: record.agentID,
        }),
      ),
    )
  }

  async function offerRequest(record: { id: string; requesterID: string; agentID?: string | null }) {
    const existing = await deps.store.find(record.requesterID, "request", record.id)
    // Each change is news again.
    if (existing) return void (await deps.store.save({ ...existing, readAt: undefined }))
    await ensure(record.requesterID, {
      kind: "result",
      sourceKind: "request",
      sourceID: record.id,
      ...(record.agentID ? { agentID: record.agentID } : {}),
    })
  }

  // Reading them sums the month's runs, and Chat asks for the inbox every few seconds, so they are held for a while.
  // Anything that finishes a step or changes settings here reads them anew.
  let held: { at: number; warnings: Promise<SpendReport.Warning[]> } | undefined
  function currentWarnings() {
    if (!held || now() - held.at > WARNINGS_HELD_MS) {
      const entry = { at: now(), warnings: deps.spendWarnings?.() ?? Promise.resolve([]) }
      held = entry
      entry.warnings.catch(() => {
        if (held === entry) held = undefined
      })
    }
    return held.warnings
  }

  /** Tells each recipient once for a limit and its day or month. */
  async function offerSpend() {
    held = undefined
    const warnings = await currentWarnings()
    for (const warning of warnings) {
      for (const recipientID of warning.recipients) {
        await ensure(recipientID, {
          kind: "spend",
          sourceKind: "spend",
          sourceID: warning.key,
          ...(warning.scope === "agent" && warning.id ? { agentID: warning.id } : {}),
        })
      }
    }
  }

  // One check at a time: events that arrive during it ask for one more.
  let checking: Promise<void> | undefined
  let again = false
  function checkSpend() {
    again = true
    held = undefined
    checking ??= (async () => {
      while (again) {
        again = false
        await offerSpend()
      }
    })().finally(() => {
      checking = undefined
    })
    return checking
  }

  async function sync() {
    const pending = await deps.runs.waits({ status: "pending" })
    await Promise.all(pending.map(offerWait))
    if (deps.access) await Promise.all(deps.access.list().map(offerAccess))
    for (const request of deps.requests?.() ?? [])
      await ensure(request.requesterID, {
        kind: "result",
        sourceKind: "request",
        sourceID: request.id,
        ...(request.agentID ? { agentID: request.agentID } : {}),
      })
    const decided = await Promise.all(
      (["resolved", "denied", "expired", "cancelled"] as const).map((status) => deps.runs.waits({ status })),
    )
    await Promise.all(
      decided.flat().map((wait) => deps.store.closeSource("wait", wait.id, wait.decision?.at ?? wait.expiresAt)),
    )
  }

  async function view(item: InboxStore.Item, actor: Auth.Actor): Promise<InboxContract.Info | undefined> {
    if (item.recipientID !== actor.id) return undefined
    if (item.sourceKind === "spend") {
      // A raised limit, or a new day or month, takes the warning away.
      const warning = (await currentWarnings()).find((entry) => entry.key === item.sourceID)
      if (!warning?.recipients.includes(actor.id)) return undefined
      return {
        ...item,
        spend: {
          scope: warning.scope,
          ...(warning.name === undefined ? {} : { name: warning.name }),
          window: warning.window,
          spent: warning.spent,
          limit: warning.limit,
        },
      }
    }
    if (item.sourceKind === "personal_agent") {
      const standing = await deps.expiry?.(item.sourceID, item.createdAt)
      return standing ? { ...item, agent: standing.name, expiresAt: standing.expiresAt } : undefined
    }
    if (item.sourceKind === "wait") {
      const wait = await deps.engine().getWait(item.sourceID, responderOf(actor))
      if (!wait || wait.status !== "pending" || Date.parse(wait.expiresAt) <= now()) {
        if (!item.closedAt) await deps.store.save({ ...item, closedAt: new Date(now()).toISOString() })
        return undefined
      }
      const run = await deps.runs.get(wait.runID)
      if (
        run &&
        !RunHost.mayAnswer(run, responderOf(actor), run.principalID ? deps.answersFor(run.agentID) : undefined)
      )
        return undefined
      // A request put to a role stays with whoever holds it.
      if (run && wait.role === undefined && (await deps.readable?.(run, actor)) === false) return undefined
      return {
        ...item,
        ...(run?.agent ? { agent: run.agent } : {}),
        ...(run?.sessionID ? { sessionID: run.sessionID } : {}),
        expiresAt: wait.expiresAt,
        wait,
      }
    }
    if (item.sourceKind === "access") {
      const record = deps.access?.list().find((entry) => entry.id === item.sourceID)
      if (!record) return undefined
      const access = await deps.access?.view(record, actor)
      if (!access) return undefined
      if (item.kind === "access" && record.state !== "pending") {
        if (!item.closedAt) await deps.store.save({ ...item, closedAt: new Date(now()).toISOString() })
        return undefined
      }
      if (item.closedAt && item.kind !== "result") return undefined
      return {
        ...item,
        agent: access.agentName,
        access: {
          id: access.id,
          agentID: access.agentID,
          agentName: access.agentName,
          requesterName: access.requesterName,
          reason: access.reason,
          need: access.need,
          state: access.state,
          decisionNote: access.decisionNote,
        },
      }
    }
    if (item.sourceKind === "request") {
      const found = deps.requests?.().find((entry) => entry.id === item.sourceID)
      if (!found) return undefined
      const { requesterID: _requester, agentID: _agent, ...request } = found
      return { ...item, agent: found.name, request }
    }
    if (item.closedAt) return undefined
    const run = item.runID ? await deps.runs.get(item.runID) : undefined
    if (run && (await deps.readable?.(run, actor)) === false) return undefined
    return {
      ...item,
      ...(run?.agent ? { agent: run.agent } : {}),
      ...(run?.sessionID ? { sessionID: run.sessionID } : {}),
    }
  }

  async function listed(actor: Auth.Actor, query: InboxContract.Query) {
    await sync()
    const rows = await deps.store.list(actor.id)
    const views = (await Promise.all(rows.map((item) => view(item, actor)))).filter(
      (item): item is InboxContract.Info => item !== undefined,
    )
    const filtered = query.kind
      ? views.filter((item) => item.kind === query.kind)
      : views.filter((item) => WAITING.includes(item.kind))
    const offset = query.offset ?? 0
    const limit = query.limit ?? 50
    return { items: filtered.slice(offset, offset + limit), total: filtered.length }
  }

  const stop = deps.engine().subscribeAll((event) => {
    void (async () => {
      if (event.type === "permission.asked" || event.type === "input.requested") {
        const wait = await deps.runs.getWait(event.request.id)
        if (wait) await offerWait(wait)
      }
      if (event.type === "wait.opened") {
        const wait = await deps.runs.getWait(event.requestID)
        if (wait) await offerWait(wait)
      }
      if (event.type === "permission.replied" || event.type === "input.replied" || event.type === "wait.closed") {
        await deps.store.closeSource("wait", event.requestID, new Date(now()).toISOString())
      }
      if (event.type === "step.finished" || event.type === "run.finished") await checkSpend()
      if (event.type === "run.finished") {
        const run = await deps.runs.get(event.runID)
        if (run) await offerResult(run)
        const leftover = await deps.runs.waits({ runID: event.runID })
        await Promise.all(
          leftover
            .filter((wait) => wait.status !== "pending")
            .map((wait) => deps.store.closeSource("wait", wait.id, new Date(now()).toISOString())),
        )
      }
    })().catch((cause: unknown) => console.error("Could not update the inbox.", cause))
  })

  void sync().catch((cause: unknown) => console.error("Could not load the inbox.", cause))

  return {
    checkSpend,
    /** Tells an owner their unused agent will be removed, once per idle spell. Answers when they were told. */
    warnExpiry: async (recipientID: string, agentID: string, sourceID: string, at: string) => {
      const existing = await deps.store.find(recipientID, "personal_agent", sourceID)
      if (existing) return existing.createdAt
      const stored = await deps.store.insert({
        id: Id.create("inbox"),
        recipientID,
        kind: "result",
        sourceKind: "personal_agent",
        sourceID,
        agentID,
        createdAt: at,
      })
      return stored.createdAt
    },
    stop,
    list: listed,
    count: async (actor: Auth.Actor) => {
      await sync()
      const rows = await deps.store.list(actor.id)
      const open = (
        await Promise.all(
          rows.map(async (item) => {
            const shown = await view(item, actor)
            return shown && WAITING.includes(shown.kind) ? shown : undefined
          }),
        )
      ).filter((item): item is InboxContract.Info => item !== undefined)
      return { waiting: open.length, unread: open.filter((item) => item.readAt === undefined).length }
    },
    get: async (itemID: string, actor: Auth.Actor) => {
      const item = await deps.store.get(itemID)
      return item ? view(item, actor) : undefined
    },
    offerAccess,
    offerRequest,
    read: async (itemID: string, actor: Auth.Actor) => {
      const item = await deps.store.get(itemID)
      if (!item || item.recipientID !== actor.id) return undefined
      const saved = item.readAt ? item : await deps.store.save({ ...item, readAt: new Date(now()).toISOString() })
      return view(saved, actor)
    },
  }
}
