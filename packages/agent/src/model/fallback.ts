export * as FallbackModel from "./fallback"

import { Model } from "../model"

export interface Options {
  /**
   * The chain is an approved provider switch: the fallbacks are its allowed alternatives, one switch is made at most,
   * and only as `Model.Request.switching` allows. See `SwitchGate`.
   */
  approved?: boolean
}

/**
 * Wraps models that already retry (`RetryModel`), which is where the same target is tried again. When one still fails
 * with a reason another provider may answer, the next model in the chain is tried, in order. It never switches on
 * `bad_request` or `aborted`, never once a provider has begun to reply (a delta, or anything an adapter reports through
 * `onOutput`) and never while `blockSwitch` holds it.
 */
export function wrap(primary: Model.Info, fallbacks: readonly Model.Info[], options: Options = {}): Model.Info {
  // An approved chain stays wrapped with no usable alternative: a run that switched must not drift back.
  if (fallbacks.length === 0 && !options.approved) return primary
  const chain = [primary, ...fallbacks]
  return {
    id: primary.id,
    ...(primary.provider ? { provider: primary.provider } : {}),
    generate: (request) => route(request, (model, watched) => model.generate(watched)),
    ...(chain.some((model) => model.stream)
      ? {
          stream: (request: Model.Request, onDelta: (delta: string) => void) =>
            route(request, (model, watched) => {
              const emit = (delta: string) => {
                watched.onOutput?.()
                onDelta(delta)
              }
              return model.stream
                ? model.stream(watched, emit)
                : model.generate(watched).then((response) => {
                    if (response.message.content) emit(response.message.content)
                    return response
                  })
            }),
        }
      : {}),
  }

  async function route(
    request: Model.Request,
    send: (model: Model.Info, request: Model.Request) => Promise<Model.Response>,
  ): Promise<Model.Response> {
    // Kept for the whole call: output seen on one attempt still counts after its retries and switches.
    let began = false
    const watched: Model.Request = {
      ...request,
      onOutput: () => {
        began = true
        request.onOutput?.()
      },
    }
    const call = async (model: Model.Info) => {
      const response = await send(model, watched)
      return {
        ...response,
        model: response.model ?? model.id,
        ...(model.provider && response.provider === undefined ? { provider: model.provider } : {}),
      }
    }
    return options.approved ? approved(watched, call, () => began) : ordered(request, call, () => began)
  }

  async function ordered(
    request: Model.Request,
    call: (model: Model.Info) => Promise<Model.Response>,
    began: () => boolean,
  ) {
    for (let index = 0; ; index++) {
      const model = chain[index]!
      try {
        return await call(model)
      } catch (error) {
        const next = chain[index + 1]
        if (next === undefined || !(error instanceof Model.Error) || !switchable(error) || began()) throw error
        if (request.signal?.aborted || (await request.blockSwitch?.())) throw error
        await request.onSwitch?.(switched(model, next, error))
      }
    }
  }

  async function approved(
    request: Model.Request,
    call: (model: Model.Info) => Promise<Model.Response>,
    began: () => boolean,
  ): Promise<Model.Response> {
    const gate = request.switching
    const only = (model: Model.Info, kept: string) =>
      call(model).catch(async (error: unknown) => {
        await stopped(request, model, error, kept)
        throw error
      })
    const held = await gate?.held()
    if (gate && held) {
      const model = chain.find((entry) => entry.id === held.model && entry.provider === held.provider)
      const refusal = model ? await gate.revoked(held, request) : "target_unavailable"
      if (!model || refusal !== undefined) {
        const error = new Model.Error(
          "provider",
          `This run switched to model '${held.model}', which may no longer be used (${refusal})`,
        )
        await request.onStop?.({ ...held, reason: error.reason, kept: refusal ?? "target_unavailable", unsent: true })
        throw error
      }
      return only(model, "already_switched")
    }
    try {
      return await call(primary)
    } catch (error) {
      if (!(error instanceof Model.Error)) throw error
      let kept = !transient(error)
        ? "not_switchable"
        : began()
          ? "output_started"
          : request.signal?.aborted
            ? "cancelled"
            : // A switch that cannot be recorded, such as during compaction, would not be remembered as the one.
              gate && request.onSwitch
              ? "no_alternative"
              : "not_allowed"
      if (gate && kept === "no_alternative") {
        for (const next of fallbacks) {
          const refusal = await gate.refuse(targetOf(next), request)
          if (refusal !== undefined) {
            kept = refusal
            continue
          }
          // Stored before the call, so a process that dies during it resumes on the same target.
          await request.onSwitch?.({ ...switched(primary, next, error), approved: true })
          return only(next, "already_switched")
        }
      }
      await stopped(request, primary, error, kept)
      throw error
    }
  }
}

async function stopped(request: Model.Request, model: Model.Info, error: unknown, kept: string) {
  if (!(error instanceof Model.Error)) return
  await request.onStop?.({ ...targetOf(model), reason: error.reason, kept })
}

function targetOf(model: Model.Info): Model.Target {
  return { model: model.id, ...(model.provider ? { provider: model.provider } : {}) }
}

function switched(from: Model.Info, to: Model.Info, error: Model.Error): Model.Switch {
  return {
    from: from.id,
    to: to.id,
    reason: error.reason,
    ...(from.provider ? { fromProvider: from.provider } : {}),
    ...(to.provider ? { toProvider: to.provider } : {}),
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

/** A failure of the provider itself. A rejected key, a denial or any other 4xx is a decision, not an outage. */
function transient(error: Model.Error) {
  if (error.reason === "rate_limit" || error.reason === "network") return true
  return error.reason === "provider" && (error.status === undefined || error.status >= 500)
}
