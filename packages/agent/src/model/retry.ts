export * as RetryModel from "./retry"

import { Model } from "../model"

export interface Options {
  /** Maximum number of retries after the first call. 0 means never retry. */
  attempts: number
  baseMs: number
  maxMs: number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** Returns [0, 1). Used for jitter. */
  random?: () => number
}

/** Retries rate limits, network failures and server errors with exponential backoff and jitter. */
export function wrap(model: Model.Info, options: Options): Model.Info {
  const sleep = options.sleep ?? defaultSleep
  const random = options.random ?? Math.random
  return {
    id: model.id,
    ...(model.provider ? { provider: model.provider } : {}),
    generate: (request) => attempts(request, () => model.generate(request)),
    ...(model.stream ? { stream: (request, onDelta) => streamed(model.stream!.bind(model), request, onDelta) } : {}),
  }

  /** Retries only while no delta was emitted: after that, a retry would repeat text the listener already has. */
  function streamed(
    stream: NonNullable<Model.Info["stream"]>,
    request: Model.Request,
    onDelta: (delta: string) => void,
  ) {
    const state = { emitted: false }
    return attempts(
      request,
      () =>
        stream(request, (delta) => {
          state.emitted = true
          onDelta(delta)
        }),
      () => state.emitted,
    )
  }

  async function attempts(request: Model.Request, call: () => Promise<Model.Response>, locked = () => false) {
    for (let attempt = 1; ; attempt++) {
      const result = await call().then(
        (response) => ({ response }),
        (error: unknown) => ({ error }),
      )
      if ("response" in result) return result.response
      const error = result.error
      if (!(error instanceof Model.Error) || attempt > options.attempts || !retryable(error) || locked()) throw error
      const delayMs = delay(error, attempt)
      await request.onRetry?.({
        attempt,
        delayMs,
        reason: error.reason,
        message: error.message,
        ...(model.provider ? { model: model.id, provider: model.provider } : {}),
      })
      await sleep(delayMs, request.signal)
    }
  }

  function delay(error: Model.Error, attempt: number) {
    if (error.retryAfterMs !== undefined) return Math.min(options.maxMs, error.retryAfterMs)
    const base = Math.min(options.maxMs, options.baseMs * 2 ** (attempt - 1))
    return Math.round(base * (0.8 + random() * 0.4))
  }
}

function retryable(error: Model.Error) {
  if (error.reason === "rate_limit" || error.reason === "network") return true
  return error.reason === "provider" && (error.status === undefined || error.status >= 500)
}

function defaultSleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Model.Error("aborted", "The request was cancelled"))
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Model.Error("aborted", "The request was cancelled"))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}
