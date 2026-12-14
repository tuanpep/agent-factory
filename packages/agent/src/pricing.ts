export * as Pricing from "./pricing"

/** What a model costs, in US dollars per million tokens. Comes from config; nothing here knows any model's price. */
export interface Price {
  inputPerMTok: number
  outputPerMTok: number
}

/** Cost of `usage` at `price`. Undefined when the model has no price, so callers can tell "free" from "unknown". */
export function cost(usage: { input: number; output: number }, price: Price | undefined): number | undefined {
  if (!price) return undefined
  return (usage.input * price.inputPerMTok + usage.output * price.outputPerMTok) / 1_000_000
}
