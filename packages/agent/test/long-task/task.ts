export * as LongTask from "./task"

/** The long task itself: one agent that reads both sets of pages and reports on every invoice, and how it is scored. */
import { z } from "zod"

import { Agent } from "../../src/agent"
import { Engine } from "../../src/engine"
import type { Model } from "../../src/model"
import { Prompts } from "../../src/prompts"
import { Store } from "../../src/store"
import { Tool } from "../../src/tool"
import { facts, invoicePage, invoicePages, ledgerPage, ledgerPages, money, truth, type Status } from "./data"

/** The platform defaults: the compaction trigger of a model with no recorded context window, and `keepRecent`. */
export const TRIGGER_TOKENS = 24_000
export const KEEP_RECENT = 8

const TASK = `Reconcile the invoices against the ledger. There are ${invoicePages} pages of invoices and ${ledgerPages} pages of ledger entries. Read all of them, one tool call per reply.

Then answer with one JSON object and nothing else, with one row for every invoice:
{"invoices":[{"id":"INV-0000","invoiceAmount":12.34,"ledgerAmount":12.34,"status":"match"}]}

status is "match", "amount_mismatch" (the ledger has another amount), "missing_from_ledger" (ledgerAmount is null) or "duplicate_in_ledger" (the ledger books the invoice twice). Copy amounts exactly as read. Never guess a figure: read the page again, or leave the row out.`

export interface Options {
  model: Model.Info
  triggerTokens?: number
  keepRecent?: number
}

export async function reconcile(options: Options) {
  const summaries: string[] = []
  const last: { messages: Model.Message[] } = { messages: [] }
  const usage = { calls: 0, input: 0, output: 0, cached: 0, cost: 0 }
  // Counted here, not from the run: the run's usage leaves out the calls compaction makes.
  const model: Model.Info = {
    id: options.model.id,
    async generate(request) {
      const sent = JSON.stringify(request.messages)
      if (request.messages[0]?.content === Prompts.COMPACTION) summaries.push(sent)
      else last.messages = structuredClone(request.messages)
      const response = await options.model.generate(request)
      usage.calls++
      usage.input += response.usage?.input ?? 0
      usage.output += response.usage?.output ?? 0
      usage.cached += response.usage?.cached ?? 0
      usage.cost += response.usage?.cost ?? 0
      return response
    },
  }
  const agent = Agent.define({
    id: "reconciler",
    name: "Reconciler",
    description: "Reconciles invented invoices against a ledger.",
    prompt: "You reconcile invoices against a ledger. Report only figures you have read.",
    tools: [
      pageTool("read_invoices", "Read one page of invoices.", invoicePages, invoicePage),
      pageTool("read_ledger", "Read one page of ledger entries.", ledgerPages, ledgerPage),
    ],
    // Twice the pages and more, so a model may read again what it lost.
    maxSteps: 60,
  })
  const store = Store.memory()
  const engine = Engine.create({
    settings: () => ({
      model,
      ruleset: { "*": "allow" },
      permissionTimeoutMs: 1000,
      compaction: {
        triggerTokens: options.triggerTokens ?? TRIGGER_TOKENS,
        keepRecent: options.keepRecent ?? KEEP_RECENT,
      },
      toolOutputMaxChars: 16_000,
    }),
    agents: Agent.registry([agent]),
    store,
  })
  const started = performance.now()
  const run = await engine.run({ task: TASK, agentID: agent.id })
  const ms = Math.round(performance.now() - started)
  const events = await store.events(run.runID)
  return {
    status: run.status,
    stopReason: run.stopReason,
    // What a run that did not complete says about why, such as a refused key or the cost limit.
    ...(run.status === "completed" ? {} : { error: run.answer }),
    ...grade(run.output ?? run.answer),
    steps: run.steps,
    compactions: events.filter((event) => event.type === "context.compacted").length,
    factsReachable: reachable(await readable(store, run.runID, JSON.stringify(last.messages))),
    factsInContext: reachable(JSON.stringify(last.messages)),
    factsSummarized: reachable(summaries.join()),
    summaryCalls: summaries.length,
    modelCalls: usage.calls,
    inputTokens: usage.input,
    outputTokens: usage.output,
    cachedShare: usage.input ? usage.cached / usage.input : 0,
    costUsd: usage.cost,
    ms,
  }
}

export type Result = Awaited<ReturnType<typeof reconcile>>

export const reachable = (text: string) => facts.filter((fact) => text.includes(fact)).length

/** The text of a request with every stored result it names by ID, which `read_result` would give the agent. */
async function readable(store: Store.Store, runID: string, request: string) {
  const ids = [...new Set(request.match(/res_[0-9a-f-]+/g))]
  const stored = await Promise.all(ids.map((id) => store.readResult(runID, id)))
  return [request, ...stored.map((result) => result?.content ?? "")].join("\n")
}

const Row = z.object({
  id: z.string(),
  invoiceAmount: z.number().nullish(),
  ledgerAmount: z.number().nullish(),
  status: z.string().nullish(),
})
const Answer = z.object({ invoices: z.array(Row) })

/**
 * Scores the answer against the known one. A wrong figure differs from the true one; an invented figure is given where
 * there is none: an unknown or repeated invoice, or a ledger amount for an invoice the ledger does not have.
 */
export function grade(answer: unknown) {
  const rows = parse(answer)
  const expected = new Map(truth.map((entry) => [entry.id, entry]))
  const seen = new Set<string>()
  const score = { correct: 0, mismatchesFound: 0, falseMismatches: 0, wrongFigures: 0, inventedFigures: 0 }
  for (const row of rows ?? []) {
    const entry = seen.has(row.id) ? undefined : expected.get(row.id)
    seen.add(row.id)
    const given = [row.invoiceAmount, row.ledgerAmount]
    const real = entry ? [entry.invoice, entry.ledger] : [null, null]
    given.forEach((figure, index) => {
      if (figure === null || figure === undefined) return
      if (real[index] === null) score.inventedFigures++
      else if (figure.toFixed(2) !== money(real[index]!)) score.wrongFigures++
    })
    if (!entry) continue
    const right =
      row.status === (entry.status satisfies Status) &&
      given.every(
        (figure, index) => (figure?.toFixed(2) ?? null) === (real[index] === null ? null : money(real[index]!)),
      )
    if (right) score.correct++
    if (right && entry.status !== "match") score.mismatchesFound++
    if (entry.status === "match" && row.status && row.status !== "match") score.falseMismatches++
  }
  return { answered: rows !== undefined, ...score }
}

/** The JSON object in a reply, with or without a code fence or words around it. */
function parse(answer: unknown) {
  if (typeof answer !== "string") return Answer.safeParse(answer).data?.invoices
  const text = answer.slice(answer.indexOf("{"), answer.lastIndexOf("}") + 1)
  return Answer.safeParse(
    (() => {
      try {
        return JSON.parse(text)
      } catch {
        return undefined
      }
    })(),
  ).data?.invoices
}

function pageTool(name: string, description: string, pages: number, read: (page: number) => string) {
  return Tool.define({
    name,
    description,
    input: z.object({ page: z.number().int().min(1).max(pages) }),
    effect: "read",
    async execute({ page }) {
      return read(page)
    },
  })
}
