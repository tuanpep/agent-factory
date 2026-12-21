export * as FallbackModel from "./fallback"

import { Model } from "../model"

/**
 * Wraps models that already retry (`RetryModel`): when one still fails with a reason another provider may answer,
 * the next model in the chain is tried, in order. It never switches on `bad_request` or `aborted`, and never after
 * a streamed delta, because the listener already saw text.
 */
export function wrap(primary: Model.Info, fallbacks: readonly Model.Info[]): Model.Info {
  if (fallbacks.length === 0) return primary
  const chain = [primary, ...fallbacks]
  return {
    id: primary.id,
    generate: (request) => attempts(request, (model) => model.generate(request)),
    ...(chain.some((model) => model.stream)
      ? {
          stream: (request: Model.Request, onDelta: (delta: string) => void) => {
            let emitted = false
            return attempts(
              request,
              (model) =>
                model.stream
                  ? model.stream(request, (delta) => {
                      emitted = true
                      onDelta(delta)
                    })
                  : model.generate(request).then((response) => {
                      if (response.message.content) onDelta(response.message.content)
                      return response
                    }),
              () => emitted,
            )
          },
        }
      : {}),
  }

  async function attempts(
    request: Model.Request,
    call: (model: Model.Info) => Promise<Model.Response>,
    locked: () => boolean = () => false,
  ): Promise<Model.Response> {
    for (let index = 0; ; index++) {
      const model = chain[index]!
      try {
        const response = await call(model)
        return response.model === undefined ? { ...response, model: model.id } : response
      } catch (error) {
        const next = chain[index + 1]
        if (next === undefined || !(error instanceof Model.Error) || !switchable(error) || locked()) throw error
        await request.onSwitch?.({ from: model.id, to: next.id, reason: error.reason })
      }
    }
  }
}

function switchable(error: Model.Error) {
  return (
    error.reason === "rate_limit" ||
    error.reason === "network" ||
    error.reason === "provider" ||
    error.reason === "auth"
  )
}
