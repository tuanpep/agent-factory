export * as Reranker from "./reranker"

/** A model that judges how well each passage answers a query. Adapters sit in `./reranker/`. */
export interface Port {
  /** One relevance score per document, in the order given; higher is better. */
  rank(query: string, documents: readonly string[], signal: AbortSignal): Promise<number[]>
}

/**
 * The items in the port's order. It rejects when the port fails, answers badly or is not done in `timeoutMs`, whether or
 * not the port heeds the signal, so a caller can keep the order it has.
 */
export async function reorder<T>(
  port: Port,
  input: { query: string; items: readonly T[]; text: (item: T) => string; timeoutMs: number },
): Promise<T[]> {
  const controller = new AbortController()
  const late = Promise.withResolvers<never>()
  const timer = setTimeout(() => {
    controller.abort()
    late.reject(new Error(`The reranker did not answer within ${input.timeoutMs} ms`))
  }, input.timeoutMs)
  const scores = await Promise.race([
    port.rank(input.query, input.items.map(input.text), controller.signal),
    late.promise,
  ]).finally(() => clearTimeout(timer))
  if (scores.length !== input.items.length || !scores.every(Number.isFinite))
    throw new Error(`The reranker returned ${scores.length} scores for ${input.items.length} passages`)
  // The sort is stable, so equal scores keep the order they came in.
  return input.items
    .map((item, index) => ({ item, score: scores[index]! }))
    .toSorted((left, right) => right.score - left.score)
    .map((entry) => entry.item)
}
