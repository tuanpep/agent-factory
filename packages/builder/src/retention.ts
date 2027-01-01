export * as RetentionService from "./retention"

import { AsyncLocalStorage } from "node:async_hooks"

import { Store } from "@xone/agent/store"
import type { Audit } from "@xone/contracts/audit"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import { Memory } from "@xone/contracts/memory"
import { Retention } from "@xone/contracts/retention"
import type { Run } from "@xone/contracts/run"

import { Access } from "./access"
import type { AgentTestStore } from "./agent-test-store"
import type { ArtifactStore } from "./artifact-store"
import type { Artifacts } from "./artifacts"
import type { FileStore } from "./file-store"
import type { MemoryStore } from "./memory-store"
import type { RetentionStore } from "./retention-store"
import type { ScoreStore } from "./score-store"

/**
 * The list of what was deleted, and of the holds and the policy in force then. It lives with the files, outside the
 * database, so restoring a database backup does not bring back what was deleted since. It holds IDs, never content.
 */
export const LEDGER_KEY = "retention/ledger.json"

const DAY_MS = 24 * 60 * 60 * 1000
/** How long a preview may be applied. */
const PREVIEW_MS = 60 * 60 * 1000
const PAGE = 500
const REPLAYER = "retention-replay"

interface Deletion {
  sessions: string[]
  runs: string[]
  files: ArtifactStore.FileRef[]
  memories: { namespace: string; id: string }[]
  testRuns: { agentID: string; id: string }[]
  testCases: { agentID: string; id: string }[]
  examples: { agentID: string; id: string }[]
}

const nothing = (): Deletion => ({
  sessions: [],
  runs: [],
  files: [],
  memories: [],
  testRuns: [],
  testCases: [],
  examples: [],
})

type Entry =
  | { type: "policy"; policy: Retention.Policy; revision: number; updatedAt: string; updatedBy: string | null }
  | { type: "hold"; hold: Retention.Hold }
  | ({ type: "delete"; id: string; at: string; by: "policy" | "person" } & Deletion)

/** What a hold is matched against. */
interface Facts {
  userID?: string | undefined
  agentIDs: string[]
  sessionID?: string | undefined
}

const covers = (hold: Retention.Hold, facts: Facts) =>
  hold.target.kind === "all" ||
  (hold.target.kind === "user"
    ? hold.target.id === facts.userID
    : hold.target.kind === "agent"
      ? facts.agentIDs.includes(hold.target.id)
      : hold.target.id === facts.sessionID)

const active = (holds: Retention.Hold[]) => holds.filter((hold) => !hold.releasedAt)
const held = (holds: Retention.Hold[], facts: Facts) => active(holds).some((hold) => covers(hold, facts))

const memoryFacts = (namespace: string): Facts => {
  const userID = /^user:([^/]+)/.exec(namespace)?.[1]
  const agentID = Memory.agentOfNamespace(namespace)
  return { userID, agentIDs: agentID ? [agentID] : [] }
}

/** When an ID was made: the first 48 bits of its UUIDv7. */
const madeAt = (id: string) =>
  parseInt(
    id
      .slice(id.indexOf("_") + 1)
      .replaceAll("-", "")
      .slice(0, 12),
    16,
  )

export class Stale extends Error {}
export class Invalid extends Error {}

export interface Input {
  store: RetentionStore.Store
  files: FileStore.Store
  /** The run store below the holds, so what is deleted here is not kept again. */
  runs: () => Store.Store
  memories: () => MemoryStore.Store
  tests: () => AgentTestStore.Store
  scores: () => ScoreStore.Store
  agentIDs: () => Promise<string[]>
  artifacts?: Artifacts.Service
  isPersonal: (agentID: string) => boolean
  accountActive?: (userID: string) => Promise<boolean>
  legacyFileDays: () => number | undefined
  record: (type: Audit.ConfigType, actor: string | null, target: string) => Promise<unknown>
  /** What agents may remember changed, so they compile again. */
  changed: () => void
  now?: () => number
}

export function create(deps: Input) {
  const { store } = deps
  const now = deps.now ?? Date.now
  const iso = (time = now()) => new Date(time).toISOString()
  const actors = new AsyncLocalStorage<string>()
  const actor = () => actors.getStore() ?? null
  let state: RetentionStore.State = {
    policy: null,
    revision: 0,
    updatedAt: null,
    updatedBy: null,
    installedAt: null,
  }

  let queue: Promise<unknown> = Promise.resolve()
  /** One change to holds, the ledger or stored content at a time, across servers. */
  const exclusive = <T>(work: () => Promise<T>): Promise<T> => {
    // Queued here first, so only one connection of this server ever waits for the lock.
    const next = queue.then(() => store.locked(work))
    queue = next.catch(() => undefined)
    return next
  }

  async function ledger(): Promise<Entry[]> {
    const blob = await deps.files.get(LEDGER_KEY)
    return blob ? (JSON.parse(await blob.text()) as { entries: Entry[] }).entries : []
  }
  const writeLedger = (entries: Entry[]) =>
    deps.files.put(LEDGER_KEY, JSON.stringify({ version: 1, entries }), "application/json")
  const append = async (...entries: Entry[]) => writeLedger([...(await ledger()), ...entries])
  const retract = async (id: string) =>
    writeLedger((await ledger()).filter((entry) => entry.type !== "delete" || entry.id !== id))

  const inventory = async () => (await deps.artifacts?.inventory()) ?? []

  async function sessionRuns(sessionID: string) {
    return Store.withDelegated(deps.runs(), await deps.runs().runs(sessionID))
  }

  const runFacts = (runs: Run.Info[], first?: { userID?: string; agentID?: string; sessionID?: string }): Facts => ({
    userID: first?.userID ?? runs[0]?.userID,
    agentIDs: [...new Set([...(first?.agentID ? [first.agentID] : []), ...runs.map((run) => run.agentID)])],
    sessionID: first?.sessionID ?? runs[0]?.sessionID ?? undefined,
  })

  /** Why memory is off for one agent, if it is. */
  function memoryOff(agentID: string): Retention.MemoryRule["off"] {
    const rules = state.policy?.memoryRules
    if (rules && !rules.allowed) return "rules"
    if (rules?.blockedAgentIDs.includes(agentID)) return "agent_blocked"
    if (
      state.installedAt &&
      state.policy?.memory.kind !== "days" &&
      !deps.isPersonal(agentID) &&
      madeAt(agentID) > Date.parse(state.installedAt)
    )
      return "period_not_set"
    return undefined
  }

  /** Why an entry of this kind may not be kept in this namespace. */
  function memoryRefusal(rules: Retention.MemoryRules | undefined, namespace: string, kind: Memory.Kind) {
    if (!rules) return undefined
    const agentID = Memory.agentOfNamespace(namespace)
    if (!rules.allowed) return "An administrator turned memory off."
    if (!rules.kinds.includes(kind)) return `An administrator does not allow ${kind} memories.`
    if (agentID && rules.blockedAgentIDs.includes(agentID)) return "An administrator turned memory off for this agent."
    if (namespace.startsWith("user:") ? !rules.personal : !rules.shared)
      return "An administrator turned this kind of memory off."
    return undefined
  }

  /** Everything due under a policy at a moment, and how much of it a hold keeps. */
  async function select(policy: Retention.Policy | null, asOf: number) {
    const holds = await store.holds()
    const items = await store.items()
    const due = nothing()
    const heldCopies: string[] = []
    let kept = 0
    const cutoff = (period: Retention.Period | undefined) =>
      period?.kind === "days" ? iso(asOf - period.days * DAY_MS) : ""
    const take = (facts: Facts, add: () => void) => (held(holds, facts) ? void kept++ : add())

    const chats = cutoff(policy?.chats)
    const deadRuns = new Set<string>()
    for (let offset = 0; chats; offset += PAGE) {
      const page = await deps.runs().listSessions({ limit: PAGE, offset })
      for (const session of page.items.filter((item) => item.updatedAt < chats)) {
        const runs = await sessionRuns(session.id)
        if (runs.some((run) => run.status === "running" || (run.finishedAt ?? run.createdAt) >= chats)) continue
        take(runFacts(runs, { userID: session.userID, agentID: session.agentID, sessionID: session.id }), () => {
          due.sessions.push(session.id)
          runs.forEach((run) => deadRuns.add(run.id))
        })
      }
      if (page.items.length < PAGE) break
    }

    const standalone = cutoff(policy?.runs)
    let cursor: string | undefined
    while (standalone) {
      const page = await deps.runs().listPage({ limit: 100, ...(cursor ? { cursor } : {}) })
      for (const root of page.items.filter((run) => !run.sessionID && !run.parentRunID)) {
        const runs = await Store.withDelegated(deps.runs(), [root])
        if (runs.some((run) => run.status === "running" || (run.finishedAt ?? run.createdAt) >= standalone)) continue
        take(runFacts(runs), () => {
          due.runs.push(root.id)
          runs.forEach((run) => deadRuns.add(run.id))
        })
      }
      cursor = page.nextCursor ?? undefined
      if (!cursor) break
    }

    const files = await inventory()
    const oldFiles = cutoff(policy?.files)
    const heldIDs = new Set<string>()
    for (const item of items) {
      if (!held(holds, item)) {
        heldCopies.push(item.id)
        continue
      }
      item.files.forEach((file) => heldIDs.add(file.id))
    }
    const copied = new Set(items.flatMap((item) => (heldCopies.includes(item.id) ? item.files.map((f) => f.id) : [])))
    const owners = new Map<string, Promise<Facts>>()
    const ownerOf = (file: ArtifactStore.FileRef) => {
      const key = file.sessionID ?? file.runID!
      const found =
        owners.get(key) ??
        (async () => {
          const session = file.sessionID ? await deps.runs().getSession(file.sessionID) : undefined
          const run = file.runID ? await deps.runs().get(file.runID) : undefined
          return runFacts(run ? [run] : [], session && { ...session, sessionID: session.id })
        })()
      owners.set(key, found)
      return found
    }
    for (const file of files) {
      if (copied.has(file.id) || (file.runID && deadRuns.has(file.runID))) {
        due.files.push(file)
        continue
      }
      if (file.sessionID && due.sessions.includes(file.sessionID)) {
        due.files.push(file)
        continue
      }
      if (!oldFiles || file.createdAt >= oldFiles) continue
      if (heldIDs.has(file.id)) kept++
      else take(await ownerOf(file), () => due.files.push(file))
    }

    const rules = policy?.memoryRules
    const oldMemory = cutoff(policy?.memory)
    for (const entry of policy ? await deps.memories().all() : []) {
      if (!(entry.updatedAt < oldMemory || memoryRefusal(rules, entry.namespace, entry.kind))) continue
      take(memoryFacts(entry.namespace), () => due.memories.push({ namespace: entry.namespace, id: entry.id }))
    }

    const tests = cutoff(policy?.tests)
    for (const agentID of tests ? await deps.agentIDs() : []) {
      const facts = { agentIDs: [agentID] }
      for (const testCase of await deps.tests().listCases(agentID))
        for (const run of await deps.tests().listRuns(agentID, testCase.id))
          if (run.createdAt < tests) take(facts, () => due.testRuns.push({ agentID, id: run.id }))
      for (const example of await deps.tests().listExamples(agentID))
        if (example.createdAt < tests) take(facts, () => due.examples.push({ agentID, id: example.id }))
    }

    due.sessions.sort()
    due.runs.sort()
    due.files.sort((a, b) => a.id.localeCompare(b.id))
    due.memories.sort((a, b) => a.id.localeCompare(b.id))
    due.testRuns.sort((a, b) => a.id.localeCompare(b.id))
    due.examples.sort((a, b) => a.id.localeCompare(b.id))
    const digest = new Bun.CryptoHasher("sha256").update(JSON.stringify([policy, due, heldCopies])).digest("hex")
    const counts: Retention.Counts = {
      chats: due.sessions.length,
      runs: due.runs.length,
      files: due.files.length,
      fileBytes: due.files.reduce((sum, file) => sum + file.sizeBytes, 0),
      memories: due.memories.length,
      tests: due.testRuns.length + due.examples.length,
      heldCopies: heldCopies.length,
    }
    return { due, heldCopies, counts, held: kept, digest }
  }

  /** Deletes exactly what is named, files first: when object storage fails, nothing else has gone. Safe to repeat. */
  async function execute(due: Deletion, by: string | null) {
    const present = new Set((await inventory()).map((file) => file.id))
    await deps.artifacts?.discard(due.files.filter((file) => present.has(file.id)))
    const record = (target: string) => deps.record("config.retention.deleted", by, target)
    let count = due.files.filter((file) => present.has(file.id)).length
    for (const file of due.files.filter((item) => present.has(item.id))) await record(file.id)
    const done = async (deleted: unknown, target: string) => {
      if (deleted === false || deleted === undefined) return
      count++
      await record(target)
    }
    for (const id of due.sessions) await done(await deps.runs().deleteSession(id), id)
    for (const id of due.runs) await done(await deps.runs().deleteRun(id), id)
    for (const { namespace, id } of due.memories) await done(await deps.memories().remove(namespace, id), id)
    for (const { agentID, id } of due.testRuns) {
      if (!(await deps.tests().getRun(agentID, id))) continue
      await deps.tests().removeRun(agentID, id)
      await done(true, id)
    }
    for (const { agentID, id } of due.testCases) await done(await deps.tests().removeCase(agentID, id), id)
    for (const { agentID, id } of due.examples) await done(await deps.tests().removeExample(agentID, id), id)
    return count
  }

  async function keep(
    input: Omit<Retention.HeldItem, "id" | "deletedAt" | "deletedBy" | "files"> & { files?: ArtifactStore.FileRef[] },
  ) {
    const item: Retention.HeldItem = {
      ...input,
      id: Id.create("heldItem"),
      deletedBy: actor(),
      deletedAt: iso(),
      files: (input.files ?? []).map(({ id, filename, sizeBytes }) => ({ id, filename, sizeBytes })),
    }
    await store.putItem(item)
    await deps.record("config.retention.held", item.deletedBy, item.sourceID)
    return item
  }

  /**
   * A person's own delete: listed first, so a restored backup deletes it again, and unlisted when it did not happen.
   * What a hold covers is copied away for the holder before it goes.
   */
  async function deleteByPerson<T>(
    due: Partial<Deletion>,
    copy: () => Promise<Retention.HeldItem[]>,
    work: () => Promise<T>,
    targets: string[],
  ) {
    const id = Id.create("deletion")
    await append({ type: "delete", id, at: iso(), by: "person", ...nothing(), ...due })
    const copies: Retention.HeldItem[] = []
    try {
      copies.push(...(await copy()))
      const result = await work()
      if (result === false || result === 0) {
        for (const item of copies) await store.removeItem(item.id)
        await retract(id)
        return result
      }
      for (const target of targets) await deps.record("config.retention.deleted", actor(), target)
      return result
    } catch (cause) {
      for (const item of copies) await store.removeItem(item.id)
      await retract(id)
      throw cause
    }
  }

  function wrapRuns(runs: Store.Store): Store.Store {
    return {
      ...runs,
      deleteSession: (sessionID) =>
        exclusive(async () => {
          const session = await runs.getSession(sessionID)
          if (!session) return runs.deleteSession(sessionID)
          const found = await sessionRuns(sessionID)
          const runIDs = new Set(found.map((run) => run.id))
          const files = (await inventory()).filter(
            (file) => file.sessionID === sessionID || (file.runID && runIDs.has(file.runID)),
          )
          // Nothing was said in it, or it cannot be deleted yet.
          if ((!found.length && !files.length) || found.some((run) => run.status === "running"))
            return runs.deleteSession(sessionID)
          const facts = runFacts(found, { userID: session.userID, agentID: session.agentID, sessionID })
          const copy = async () => {
            if (!held(await store.holds(), facts)) return []
            const transcript = await Promise.all(
              found.map(async (run) => ({
                info: run,
                messages: await runs.messages(run.id),
                events: await runs.events(run.id),
                evaluations: await deps.scores().evaluationsByRun(run.id),
              })),
            )
            return [
              await keep({
                ...facts,
                kind: "chat",
                sourceID: sessionID,
                runIDs: [...runIDs],
                files,
                content: { session, runs: transcript },
              }),
            ]
          }
          return deleteByPerson({ sessions: [sessionID], files }, copy, () => runs.deleteSession(sessionID), [
            sessionID,
          ])
        }),
    }
  }

  function wrapMemories(memories: MemoryStore.Store): MemoryStore.Store {
    const remove = async <T>(records: MemoryStore.Record[], work: () => Promise<T>) => {
      if (!records.length) return work()
      const holds = await store.holds()
      const copy = async () => {
        const copies: Retention.HeldItem[] = []
        for (const record of records) {
          const facts = memoryFacts(record.namespace)
          if (!held(holds, facts)) continue
          copies.push(
            await keep({
              ...facts,
              kind: "memory",
              sourceID: record.id,
              runIDs: [],
              content: { record, versions: await memories.versions(record.namespace, record.id) },
            }),
          )
        }
        return copies
      }
      return deleteByPerson(
        { memories: records.map(({ namespace, id }) => ({ namespace, id })) },
        copy,
        work,
        records.map((record) => record.id),
      )
    }
    const one = async (id: string, owns: (record: MemoryStore.Record) => boolean) => {
      const record = await memories.get(id)
      return record && owns(record) ? [record] : []
    }
    return {
      ...memories,
      remove: (namespace, id) =>
        exclusive(async () =>
          remove(await one(id, (record) => record.namespace === namespace), () => memories.remove(namespace, id)),
        ),
      removeOwned: (userID, id) =>
        exclusive(async () =>
          remove(await one(id, (record) => Memory.ownedNamespace(record.namespace, userID)), () =>
            memories.removeOwned(userID, id),
          ),
        ),
      purgeUser: (userID, options) =>
        exclusive(async () =>
          remove(await memories.listOwned(userID, { status: "all", includeInvalid: true }), () =>
            memories.purgeUser(userID, options),
          ),
        ),
    }
  }

  /** Test results of a held agent are neither trimmed nor lost with their case. */
  function wrapTests(tests: AgentTestStore.Store): AgentTestStore.Store {
    const agentHeld = async (agentID: string) => held(await store.holds(), { agentIDs: [agentID] })
    const copy = async (agentID: string, sourceID: string, content: unknown) =>
      (await agentHeld(agentID))
        ? [await keep({ kind: "test", sourceID, agentIDs: [agentID], runIDs: [], content })]
        : []
    return {
      ...tests,
      createRun: async (agentID, run, options) =>
        tests.createRun(agentID, run, (await agentHeld(agentID)) ? { keepLast: 1_000_000 } : options),
      removeCase: (agentID, caseID) =>
        exclusive(async () => {
          const found = await tests.getCase(agentID, caseID)
          if (!found) return tests.removeCase(agentID, caseID)
          return deleteByPerson(
            { testCases: [{ agentID, id: caseID }] },
            async () => copy(agentID, caseID, { case: found, runs: await tests.listRuns(agentID, caseID) }),
            () => tests.removeCase(agentID, caseID),
            [caseID],
          )
        }),
      removeExample: (agentID, exampleID) =>
        exclusive(async () => {
          const found = (await tests.listExamples(agentID)).find((example) => example.id === exampleID)
          if (!found) return tests.removeExample(agentID, exampleID)
          return deleteByPerson(
            { examples: [{ agentID, id: exampleID }] },
            () => copy(agentID, exampleID, found),
            () => tests.removeExample(agentID, exampleID),
            [exampleID],
          )
        }),
      removeForAgent: async (agentID) => {
        if (!(await agentHeld(agentID))) await tests.removeForAgent(agentID)
      },
    }
  }

  /** An evaluation's own age limit waits while any hold stands. */
  const wrapScores = (scores: ScoreStore.Store): ScoreStore.Store => ({
    ...scores,
    expireEvaluations: async (at) => {
      if (!active(await store.holds()).length) await scores.expireEvaluations(at)
    },
  })

  /** Takes a run a restored backup shows as running, whose process is long gone, and closes it. */
  async function settle(runIDs: string[]) {
    if (!runIDs.length) return
    const running = (await deps.runs().orphans(now() + DAY_MS)).filter((orphan) => runIDs.includes(orphan.runID))
    for (const { runID, owner } of running) {
      const run = await deps.runs().get(runID)
      if (!run || !(await deps.runs().adopt(runID, owner, REPLAYER))) continue
      await deps.runs().finish(runID, REPLAYER, {
        status: "interrupted",
        answer: "",
        steps: run.steps,
        toolCalls: run.toolCalls,
        toolErrors: run.toolErrors,
        usage: run.usage,
        messages: (await deps.runs().messages(runID)) ?? [],
      })
    }
  }

  async function replayDeletion(entry: Extract<Entry, { type: "delete" }>) {
    const holds = await store.holds()
    const sessions = new Map<string, string[]>()
    for (const id of [...entry.sessions, ...entry.runs]) {
      const runs = entry.sessions.includes(id)
        ? await sessionRuns(id)
        : await Store.withDelegated(deps.runs(), [...(await deps.runs().getRuns([id])).values()])
      sessions.set(
        id,
        runs.map((run) => run.id),
      )
    }
    await settle([...sessions.values()].flat())
    // A person's own delete goes through the holds again, so a hold placed before it still gets its copy.
    if (entry.by === "person") {
      let count = 0
      const runs = wrapRuns(deps.runs())
      for (const id of entry.sessions)
        if (await deps.runs().getSession(id)) count += Number(await runs.deleteSession(id))
      const memories = wrapMemories(deps.memories())
      for (const { namespace, id } of entry.memories) count += Number(await memories.remove(namespace, id))
      const tests = wrapTests(deps.tests())
      for (const { agentID, id } of entry.testCases) count += Number(await tests.removeCase(agentID, id))
      for (const { agentID, id } of entry.examples) count += Number(await tests.removeExample(agentID, id))
      const kept = new Set(
        (await store.items()).flatMap((item) => (held(holds, item) ? item.files : [])).map((f) => f.id),
      )
      return count + (await execute({ ...nothing(), files: entry.files.filter((file) => !kept.has(file.id)) }, null))
    }
    return execute(entry, null)
  }

  async function ownedHold(holdID: string, who: Auth.Actor) {
    Access.requireAdmin(who)
    const hold = (await store.holds()).find((item) => item.id === holdID)
    if (!hold || hold.releasedAt) return undefined
    if (hold.ownerID !== who.id) throw new Access.ForbiddenError("Only the owner of this hold can see what it kept")
    return hold
  }

  const heldBy = async (hold: Retention.Hold) => (await store.items()).filter((item) => covers(hold, item))

  const info = (): Retention.Info => ({
    policy: state.policy,
    revision: state.revision,
    updatedAt: state.updatedAt,
    updatedBy: state.updatedBy,
    legacyFileDays: state.policy ? null : (deps.legacyFileDays() ?? null),
  })

  /** Reads what this or another server saved. */
  async function refresh() {
    const next = await store.state()
    const differs = JSON.stringify(next) !== JSON.stringify(state)
    state = next
    return differs
  }

  return {
    refresh,
    wrapRuns,
    wrapMemories,
    wrapTests,
    wrapScores,
    memoryOff,
    /** What an agent's own settings come to under the admin's rule. */
    memoryFor: (agentID: string, settings: Memory.Settings): Memory.Settings => {
      const rules = state.policy?.memoryRules
      if (memoryOff(agentID))
        return {
          ...settings,
          scope: "none",
          shared: { access: "none" },
          extraction: Memory.DEFAULT_EXTRACTION,
          readOnly: true,
        }
      return {
        ...settings,
        ...(rules && !rules.personal ? { scope: "none" as const } : {}),
        ...(rules && !rules.shared ? { shared: { access: "none" as const } } : {}),
      }
    },
    /** For the guarded memory store: the admin's rule wins over whoever writes. */
    memoryRule: {
      refusal: (namespace: string, kind: Memory.Kind) => {
        const agentID = Memory.agentOfNamespace(namespace)
        if (agentID && memoryOff(agentID) === "period_not_set")
          return "Memory is off for this agent until an administrator sets how long memory is kept."
        return memoryRefusal(state.policy?.memoryRules, namespace, kind)
      },
      expires: (at: number) =>
        state.policy?.memory.kind === "days" ? at + state.policy.memory.days * DAY_MS : undefined,
    },
    /** Runs `work` as this person, so its deletions name them. */
    actingAs: <T>(userID: string, work: () => T): T => actors.run(userID, work),
    /** Whether a deleted conversation's files were kept for a hold. */
    retained: async (sessionID: string) => (await store.items()).some((item) => item.sessionID === sessionID),
    /** Whether the saved policy has replaced the older files age limit. */
    governs: () => state.policy !== null,
    /** Whether the older files age limit must delete nothing now. */
    legacyPaused: async () => (await store.state()).policy !== null || active(await store.holds()).length > 0,

    async info(who: Auth.Actor) {
      Access.requireAdmin(who)
      await refresh()
      return info()
    },

    async preview(input: Retention.PreviewInput, who: Auth.Actor): Promise<Retention.Preview> {
      Access.requireAdmin(who)
      await refresh()
      const asOf = now()
      const { digest, counts, held } = await select(input.policy ?? state.policy, asOf)
      return { asOf: iso(asOf), digest, counts, held }
    },

    /** Saves the policy, when one is given, and deletes exactly what the preview named. */
    apply: (input: Retention.ApplyInput, who: Auth.Actor): Promise<Retention.Applied> =>
      exclusive(async () => {
        Access.requireAdmin(who)
        await refresh()
        const policy = input.policy ?? state.policy
        if (!policy) throw new Invalid("Choose how long data is kept first")
        const asOf = Date.parse(input.asOf)
        if (!(asOf <= now() && asOf > now() - PREVIEW_MS)) throw new Stale("Preview again: this preview is too old")
        const selected = await select(policy, asOf)
        if (selected.digest !== input.digest)
          throw new Stale("Preview again: what would be deleted changed since the preview")

        const deletionID = Id.create("deletion")
        const saved = input.policy
          ? { policy, revision: state.revision + 1, updatedAt: iso(), updatedBy: who.id }
          : undefined
        const items = (await store.items()).filter((item) => selected.heldCopies.includes(item.id))
        await append(...(saved ? [{ type: "policy" as const, ...saved, policy }] : []), {
          type: "delete",
          id: deletionID,
          at: iso(),
          by: "policy",
          ...selected.due,
        })
        if (saved) {
          await store.savePolicy(saved)
          state = { ...state, ...saved }
          await deps.record("config.retention.policy_saved", who.id, "retention")
          deps.changed()
        }
        await execute(selected.due, who.id)
        for (const item of items) {
          await store.removeItem(item.id)
          await deps.record("config.retention.deleted", who.id, item.sourceID)
        }
        await deps.record("config.retention.applied", who.id, deletionID)
        return { deletionID, counts: selected.counts, held: selected.held }
      }),

    async holds(who: Auth.Actor) {
      Access.requireAdmin(who)
      return store.holds()
    },

    placeHold: (input: Retention.HoldInput, who: Auth.Actor) =>
      exclusive(async () => {
        Access.requireAdmin(who)
        const hold: Retention.Hold = { ...input, id: Id.create("hold"), ownerID: who.id, createdAt: iso() }
        await append({ type: "hold", hold })
        await store.putHold(hold)
        await deps.record("config.retention.hold_placed", who.id, hold.id)
        return hold
      }),

    /** Its owner releases a hold; another admin may only when the owner's account is gone. */
    releaseHold: (holdID: string, who: Auth.Actor) =>
      exclusive(async () => {
        Access.requireAdmin(who)
        const found = (await store.holds()).find((hold) => hold.id === holdID)
        if (!found || found.releasedAt) return undefined
        if (found.ownerID !== who.id && ((await deps.accountActive?.(found.ownerID)) ?? true))
          throw new Access.ForbiddenError("Only the owner of this hold can release it")
        const hold = { ...found, releasedAt: iso(), releasedBy: who.id }
        await append({ type: "hold", hold })
        await store.putHold(hold)
        await deps.record("config.retention.hold_released", who.id, hold.id)
        return hold
      }),

    async held(holdID: string, who: Auth.Actor) {
      const hold = await ownedHold(holdID, who)
      if (!hold) return undefined
      await deps.record("config.retention.held_opened", who.id, hold.id)
      return heldBy(hold)
    },

    async heldFile(holdID: string, itemID: string, fileID: string, who: Auth.Actor) {
      const hold = await ownedHold(holdID, who)
      const item = hold && (await heldBy(hold)).find((found) => found.id === itemID)
      const file = item && (await inventory()).find((found) => found.id === fileID)
      if (!file || !item.files.some((found) => found.id === fileID)) return undefined
      await deps.record("config.retention.held_opened", who.id, hold!.id)
      const blob = await deps.artifacts!.bytes(file)
      return blob && { filename: file.filename, blob }
    },

    rule(agentID?: string): Retention.MemoryRule {
      const rules = state.policy?.memoryRules ?? Retention.DEFAULT_MEMORY_RULES
      const off = agentID ? memoryOff(agentID) : rules.allowed ? undefined : "rules"
      return { rules, period: state.policy?.memory ?? null, ...(off ? { off } : {}) }
    },

    /**
     * Applies what the ledger holds and the database does not know: holds, the policy and deletions made since a
     * restored backup. Run before anyone can sign in; it throws when the ledger cannot be read.
     */
    async replay() {
      await refresh()
      let count = 0
      for (const entry of await ledger()) {
        if (entry.type === "hold") {
          const known = (await store.holds()).find((hold) => hold.id === entry.hold.id)
          if (!known || (entry.hold.releasedAt && !known.releasedAt)) await store.putHold(entry.hold)
          continue
        }
        if (entry.type === "policy") {
          if (entry.revision <= state.revision) continue
          const { type: _, ...saved } = entry
          await store.savePolicy(saved)
          await refresh()
          deps.changed()
          continue
        }
        count += await replayDeletion(entry)
      }
      if (count) await deps.record("config.retention.replayed", null, "retention")
      return count
    },
  }
}

export type Service = ReturnType<typeof create>
