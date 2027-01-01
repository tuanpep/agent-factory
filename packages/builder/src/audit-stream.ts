export * as AuditStreamView from "./audit-stream"

import { Redact } from "@xone/agent/redact"
import { AuditStream } from "@xone/contracts/audit-stream"
import type { RunFact } from "@xone/contracts/run-fact"
import type { Settings } from "@xone/contracts/settings"
import { HttpRequest } from "@xone/tools/http-request"

import { AuditReport } from "./audit"
import type { AuditStore } from "./audit-store"
import type { AuditStreamStore, Entry } from "./audit-stream-store"
import type { IdentityStore } from "./identity-store"
import type { RunFactStore } from "./run-fact-store"
import { WebhookSignature } from "./webhook-signature"

const BATCH = 500
const PUSH_BATCH = 100
const PUSH_BATCHES_PER_TICK = 20
const MAX_BACKOFF_MS = 5 * 60_000
/** The account log does not number its events in commit order, so the last ones are read again. */
const ACCOUNT_OVERLAP = 200

export interface Input {
  store: AuditStreamStore.Store
  audit: Pick<AuditStore.Store, "since">
  facts: Pick<RunFactStore.Store, "since">
  accountEvents?: (after: number) => Promise<IdentityStore.StoredAuthEvent[]>
  /** Known secret values of this person and of the platform, removed from every record. */
  secrets: (actor: string | null) => readonly string[]
  settings: () => Settings.Info
  /** The signing secret a push target names. */
  resolveSecret?: (name: string) => Promise<string | undefined>
  approvedInternalHosts: () => string[]
  now?: () => number
  report?: (message: string) => void
}

/** Words that name a refusal in an action. */
const DENIED = /(rejected|refused|denied)$/

function fromAuth(record: AuditStore.Record | AuditStore.ConfigRecord): Entry {
  const time = new Date(record.time).toISOString()
  if ("target" in record)
    return {
      key: `config:${record.seq}`,
      time,
      category: "configuration",
      action: record.type,
      actor: record.actor,
      account: null,
      target: record.target,
      result: DENIED.test(record.type) ? "denied" : "ok",
      ...(record.target.startsWith("run_") ? { runID: record.target } : {}),
      ...(record.target.startsWith("agt_") ? { agentID: record.target } : {}),
      detail: defined({
        version: record.version,
        hash: record.hash,
        contributors: record.contributors?.join(","),
      }),
    }
  return {
    key: `auth:${record.seq}`,
    time,
    category: "account",
    action: record.type,
    actor: record.actor,
    account: null,
    target: record.subject ?? "",
    result: record.outcome,
    detail: defined({ ip: record.ip, userAgent: record.userAgent, reason: record.reason }),
  }
}

function fromAccount(record: ReturnType<typeof AuditReport.oauthRecords>[number]): Entry {
  return {
    key: `oauth:${record.seq}`,
    time: new Date(record.time).toISOString(),
    category: "account",
    action: record.type,
    actor: record.actor,
    account: null,
    target: record.subject ?? "",
    result: record.type === "oauth.denied" ? "denied" : record.outcome,
    detail: defined({ clientID: record.clientID, grantID: record.grantID, host: record.host, reason: record.reason }),
  }
}

/**
 * The facts of one run as records: the run, its calls, the decisions about them and its writes. A personal agent's
 * records say that something was done, not which tool: its tool names tell what the owner worked on.
 */
function fromFact(fact: RunFact.Info): Entry[] {
  const base = {
    actor: fact.userID ?? null,
    account: fact.accountID ?? null,
    runID: fact.runID,
    agentID: fact.agentID,
  }
  const iso = (time: string) => new Date(time).toISOString()
  const personal = fact.scope === "personal"
  const tool = (name: string) => (personal ? "private" : name)
  return [
    {
      ...base,
      key: `run:${fact.runID}`,
      time: iso(fact.finishedAt),
      category: "run",
      action: "run.finished",
      target: fact.agentID,
      result: fact.status === "completed" ? "ok" : "error",
      detail: defined({
        status: fact.status,
        stopReason: fact.stopReason,
        origin: fact.origin?.kind,
        workClass: fact.workClass,
        model: fact.model,
        parentRunID: fact.parentRunID,
        startedAt: fact.startedAt,
        steps: fact.steps,
        toolCalls: fact.toolCalls,
      }),
    },
    ...fact.actions.map((action, index): Entry => ({
      ...base,
      key: `run:${fact.runID}:call:${index}`,
      time: iso(action.time),
      category: "tool_call",
      action: "tool.called",
      target: tool(action.tool),
      result: action.approval === "denied" || action.approval === "rejected" ? "denied" : action.outcome,
      detail: defined({
        step: action.step,
        effect: action.effect,
        approval: action.approval,
        notRun: action.notRun,
        ...(personal ? {} : { toolboxID: action.toolboxID, toolboxVersion: action.toolboxVersion }),
        effectID: action.effectID,
        childRunID: action.childRunID,
      }),
    })),
    ...fact.approvals.map((approval): Entry => ({
      ...base,
      key: `run:${fact.runID}:approval:${approval.id}:${approval.status}`,
      time: iso(approval.decidedAt ?? approval.askedAt),
      category: "approval",
      action: `approval.${approval.status}`,
      // Who decided. The person the run was for is in `detail.askedFor`.
      actor: approval.decidedBy ?? null,
      target: tool(approval.tool),
      result: approval.status === "resolved" ? "ok" : approval.status === "pending" ? "unknown" : "denied",
      detail: defined({
        approvalID: approval.id,
        kind: approval.kind,
        step: approval.step,
        askedAt: approval.askedAt,
        askedFor: fact.userID,
      }),
    })),
    ...fact.writes.map((write): Entry => ({
      ...base,
      key: `write:${write.id}:${write.state}:${write.reconciliation?.at ?? ""}`,
      time: iso(write.reconciliation?.at ?? write.updatedAt),
      category: "write",
      action: write.reconciliation ? "write.settled" : `write.${write.state}`,
      actor: write.reconciliation?.by ?? base.actor,
      target: tool(write.tool),
      result:
        write.reconciliation?.outcome === "applied" || write.state === "succeeded"
          ? "ok"
          : write.reconciliation || write.state === "failed" || write.state === "not_sent"
            ? "error"
            : "unknown",
      detail: defined({
        effectID: write.id,
        state: write.state,
        step: write.step,
        outcome: write.reconciliation?.outcome,
        source: write.reconciliation?.source,
        askedFor: fact.userID,
      }),
    })),
  ]
}

/** Only the values that are there. */
function defined(values: Record<string, string | number | null | undefined>) {
  return Object.fromEntries(
    Object.entries(values).filter(
      (entry): entry is [string, string | number] => entry[1] !== null && entry[1] !== undefined,
    ),
  )
}

export function create(deps: Input) {
  const { store } = deps
  const now = deps.now ?? Date.now

  function redacted(entry: Entry): Entry {
    const values = deps.secrets(entry.actor)
    const clean = (text: string) => Redact.text(text, values)
    return {
      ...entry,
      target: clean(entry.target),
      action: clean(entry.action),
      detail: Object.fromEntries(
        Object.entries(entry.detail).map(([name, value]) => [name, typeof value === "string" ? clean(value) : value]),
      ),
    }
  }

  /** Reads one source from where it was left, a page at a time. */
  async function drain<T>(
    name: string,
    page: (after: number) => Promise<T[]>,
    seqOf: (item: T) => number,
    entries: (item: T) => Entry[],
    overlap = 0,
  ) {
    let after = Math.max(0, (await store.position(name)) - overlap)
    for (;;) {
      const items = await page(after)
      if (!items.length) return
      await store.append(items.flatMap(entries).map(redacted))
      after = seqOf(items.at(-1)!)
      await store.advance(name, after)
      if (items.length < BATCH) return
    }
  }

  async function readSources() {
    await drain(
      "audit",
      (after) => deps.audit.since(after, BATCH),
      (record) => record.seq,
      (record) => [fromAuth(record)],
    )
    const events = deps.accountEvents
    if (events)
      await drain(
        "account",
        async (after) => (await events(after)).slice(0, BATCH),
        (event) => event.seq,
        (event) => AuditReport.oauthRecords(event).map(fromAccount),
        ACCOUNT_OVERLAP,
      )
    await drain(
      "facts",
      (after) => deps.facts.since(after, BATCH),
      (item) => item.seq,
      (item) => fromFact(item.fact),
    )
  }

  let reading: Promise<void> = Promise.resolve()
  /** Brings the stream up to date with its sources. Safe to call from several processes. */
  const collect = () => {
    const next = reading.then(readSources)
    reading = next.catch(() => undefined)
    return next
  }

  let failures = 0
  let retryAt = 0

  /** Sends what the receiver has not taken. A batch counts only when it answers 2xx, so it may arrive twice. */
  async function deliver() {
    const target = deps.settings().auditPush
    if (!target || now() < retryAt) return
    for (let batch = 0; batch < PUSH_BATCHES_PER_TICK; batch++) {
      const records = await store.search({ after: await store.position("push") }, PUSH_BATCH)
      if (!records.length) return
      const first = records[0]!.seq
      const last = records.at(-1)!.seq
      const sent = await send(
        target,
        JSON.stringify({ version: AuditStream.VERSION, records }),
        `audit_${first}_${last}`,
      )
        .then(() => true)
        .catch((cause: unknown) => {
          failures++
          retryAt = now() + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** failures)
          deps.report?.(`Audit push failed: ${cause instanceof Error ? cause.message : String(cause)}`)
          return false
        })
      if (!sent) return
      failures = 0
      await store.advance("push", last)
    }
  }

  async function send(target: NonNullable<Settings.Info["auditPush"]>, body: string, id: string) {
    const secret = await deps.resolveSecret?.(target.secretName)
    if (!secret) throw new Error(`No secret named ${target.secretName} to sign with`)
    const timestamp = String(Math.floor(now() / 1000))
    const url = new URL(target.url)
    await HttpRequest.send({
      url,
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": WebhookSignature.standard(secret, id, timestamp, body),
      },
      body,
      // The admin named this address, so it may be on an internal network.
      policy: { allowHosts: [url.hostname], approvedInternalHosts: [...deps.approvedInternalHosts(), url.hostname] },
      timeoutMs: 10_000,
      maxBytes: 8 * 1024,
      maxRedirects: 0,
    })
  }

  return {
    collect,
    async tick() {
      await collect()
      await deliver()
    },
    async read(query: AuditStream.Query = {}): Promise<AuditStream.Page> {
      const parsed = AuditStream.Query.parse(query)
      const limit = parsed.limit ?? 100
      const iso = (time: string | undefined) => (time === undefined ? undefined : new Date(time).toISOString())
      await collect()
      const items = await store.search({ ...parsed, from: iso(parsed.from), to: iso(parsed.to) }, limit)
      const last = items.at(-1)
      return {
        version: AuditStream.VERSION,
        items,
        next:
          parsed.after !== undefined
            ? (last?.seq ?? parsed.after)
            : last && items.length === limit
              ? `${last.time}|${last.seq}`
              : null,
      }
    },
  }
}

export type Service = ReturnType<typeof create>
