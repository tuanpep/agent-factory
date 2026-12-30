export * as Scripted from "./scripted"

/**
 * A model for CI that needs no provider. It reads the pages in order without repeating a figure, and answers only from
 * what its last request still holds. Asked for a summary, it repeats every fact it is handed and no other: the best a
 * summarizer could do.
 */
import type { Model } from "../../src/model"
import { Prompts } from "../../src/prompts"
import { facts, invoicePages, ledgerPages } from "./data"

export function create(): Model.Info {
  const calls = [
    ...Array.from({ length: invoicePages }, (_, index) => ({ name: "read_invoices", page: index + 1 })),
    ...Array.from({ length: ledgerPages }, (_, index) => ({ name: "read_ledger", page: index + 1 })),
  ]
  const state = { next: 0 }
  return {
    id: "scripted",
    async generate(request) {
      const text = JSON.stringify(request.messages)
      const usage = { input: Math.ceil(text.length / 4), output: 20, total: Math.ceil(text.length / 4) + 20 }
      const stop = (content: string): Model.Response => ({
        message: { role: "assistant", content },
        finishReason: "stop",
        usage,
      })
      if (request.messages[0]?.content === Prompts.COMPACTION) {
        const found = facts.filter((fact) => String(request.messages[1]?.content).includes(fact))
        return stop(
          Prompts.SUMMARY_SECTIONS.map(
            (name) => `## ${name}\n${name === "Identifiers" && found.length ? found.join("\n") : "- none"}`,
          ).join("\n"),
        )
      }
      const call = calls[state.next++]
      if (!call) return stop(answer(text))
      return {
        message: {
          role: "assistant",
          content: null,
          toolCalls: [{ id: `call_${state.next}`, name: call.name, arguments: JSON.stringify({ page: call.page }) }],
        },
        finishReason: "tool_calls",
        usage,
      }
    },
  }
}

type Row = { id: string; invoiceAmount: number; ledgerAmount: number | null; status: string }

/** Reports the invoices it can support. It calls one missing only when it can read the whole ledger. */
function answer(context: string) {
  const invoices = new Map(
    [...context.matchAll(/INVOICE (INV-\d+) total (\d+\.\d{2}) EUR/g)].map((found) => [found[1]!, Number(found[2])]),
  )
  const entries = new Map(
    [...context.matchAll(/LEDGER (L-\d+) (INV-\d+) amount (\d+\.\d{2}) EUR/g)].map((found) => [
      found[1]!,
      { id: found[2]!, amount: Number(found[3]) },
    ]),
  )
  const complete = entries.size === facts.filter((fact) => fact.startsWith("LEDGER")).length
  return JSON.stringify({
    invoices: [...invoices].flatMap(([id, invoiceAmount]): Row[] => {
      const booked = [...entries.values()].filter((entry) => entry.id === id)
      if (!booked.length)
        return complete ? [{ id, invoiceAmount, ledgerAmount: null, status: "missing_from_ledger" }] : []
      const ledgerAmount = booked[0]!.amount
      const status =
        booked.length > 1 ? "duplicate_in_ledger" : ledgerAmount === invoiceAmount ? "match" : "amount_mismatch"
      return [{ id, invoiceAmount, ledgerAmount, status }]
    }),
  })
}
