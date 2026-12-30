export * as LongTaskData from "./data"

/**
 * Fifty invented invoices and the ledger to reconcile them against, with the planted differences. Every company, item
 * and figure is made up here, and the same on every call.
 */
export const INVOICES = 50
export const PAGE_SIZE = 5

export type Status = "match" | "amount_mismatch" | "missing_from_ledger" | "duplicate_in_ledger"

/** What a right answer says about one invoice. Amounts are in cents. */
export interface Truth {
  id: string
  invoice: number
  ledger: number | null
  status: Status
}

const AMOUNT_MISMATCH = new Map([
  [3, 900],
  [11, -4500],
  [19, 10_000],
  [27, -1],
  [44, 270],
])
const MISSING = new Set([8, 36])
const DUPLICATE = new Set([23])

export const truth: Truth[] = Array.from({ length: INVOICES }, (_, index) => {
  const n = index + 1
  const invoice = 10_000 + ((n * 791_933) % 900_000)
  const difference = AMOUNT_MISMATCH.get(n)
  return {
    id: `INV-${2000 + n}`,
    invoice,
    ledger: MISSING.has(n) ? null : invoice + (difference ?? 0),
    status: MISSING.has(n)
      ? "missing_from_ledger"
      : DUPLICATE.has(n)
        ? "duplicate_in_ledger"
        : difference === undefined
          ? "match"
          : "amount_mismatch",
  }
})

export const money = (cents: number) => (cents / 100).toFixed(2)

// The ledger is in another order than the invoices (17 has no common factor with 50), and one entry is booked twice.
const booked = Array.from({ length: INVOICES }, (_, index) => truth[(index * 17) % INVOICES]!).flatMap((entry) =>
  entry.ledger === null ? [] : entry.status === "duplicate_in_ledger" ? [entry, entry] : [entry],
)

const invoiceFacts = truth.map((entry) => `INVOICE ${entry.id} total ${money(entry.invoice)} EUR`)
const ledgerFacts = booked.map(
  (entry, index) => `LEDGER L-${String(index + 1).padStart(3, "0")} ${entry.id} amount ${money(entry.ledger!)} EUR`,
)

/** Each figure as the line a tool result states it in. A fact is reachable while its line can still be read. */
export const facts = [...invoiceFacts, ...ledgerFacts]

export const invoicePages = Math.ceil(invoiceFacts.length / PAGE_SIZE)
export const ledgerPages = Math.ceil(ledgerFacts.length / PAGE_SIZE)

export const invoicePage = (page: number) => render("Invoices", invoiceFacts, page)
export const ledgerPage = (page: number) => render("Ledger entries", ledgerFacts, page)

/** Padded like a real record, so twenty pages pass the default compaction trigger several times over. */
function render(title: string, lines: string[], page: number) {
  const start = (page - 1) * PAGE_SIZE
  const records = lines.slice(start, start + PAGE_SIZE).map((line, index) => {
    const n = start + index + 1
    const remarks = Array.from(
      { length: 14 },
      (_, item) => `  item ${item + 1}: invented supply lot ${n}-${item + 1}, received and checked at the sample depot`,
    )
    return [line, `  counterparty: Example Trading ${(n % 7) + 1} (invented)`, ...remarks].join("\n")
  })
  return `${title}, page ${page} of ${Math.ceil(lines.length / PAGE_SIZE)}\n\n${records.join("\n\n")}`
}
