export * as Limit from "./limit"

/** A spending limit over every call of an evaluation, compaction summaries and retries included. */
import { costOf } from "../../src/host"
import { Model } from "../../src/model"

export interface Price {
  inputPerMTok: number
  outputPerMTok: number
  cachedPerMTok?: number
  cacheWritePerMTok?: number
}

export interface Options {
  price: Price
  maxCost: number
  /** Most tokens one reply may have, so what a call can cost is known before it is made. */
  maxTokens: number
}

/**
 * A call is refused before it is sent when its worst case no longer fits under `maxCost`, and no call is made after
 * that. The prompt is estimated generously at one token per three characters. A call that fails after it may have been
 * billed, or reports no usage, is charged its worst case.
 */
export function create(options: Options) {
  const state = { spent: 0, reached: false }
  const wrap = (model: Model.Info): Model.Info => ({
    id: model.id,
    async generate(request) {
      const input = Math.ceil(JSON.stringify([request.messages, request.tools ?? []]).length / 3)
      const dearest = Math.max(options.price.inputPerMTok, options.price.cacheWritePerMTok ?? 0)
      const worst = (input * dearest + options.maxTokens * options.price.outputPerMTok) / 1_000_000
      if (state.reached || state.spent + worst > options.maxCost) {
        state.reached = true
        throw new Model.Error("bad_request", `The evaluation reached its cost limit of $${options.maxCost}`)
      }
      const response = await model.generate(request).catch((cause: unknown) => {
        const unbilled = cause instanceof Model.Error && ["auth", "bad_request", "rate_limit"].includes(cause.reason)
        if (!unbilled) state.spent += worst
        throw cause
      })
      const cost = response.usage ? (response.usage.cost ?? costOf(response.usage, options.price)) : worst
      state.spent += cost
      return response.usage ? { ...response, usage: { ...response.usage, cost } } : response
    },
  })
  return { wrap, state }
}
