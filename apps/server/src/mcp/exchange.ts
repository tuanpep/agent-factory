export * as McpExchange from "./exchange"

/**
 * What one 2026-07-28 `tools/call` keeps between its requests. That revision has no server-to-client requests: a
 * question is returned as `input_required` and answered by a retry of the call, while the run waits here. An
 * unanswered question is refused after `timeoutMs`. Progress goes to whichever request is currently waiting.
 */
export function create<Params, Answer, Notification extends { params: object }>(timeoutMs: number) {
  const pending = new Map<string, { params: Params; answer(answer?: Answer): void }>()
  const waiting = new Set<() => void>()
  let count = 0
  let sink: { token: string | number; send: (notification: Notification) => Promise<void> } | undefined
  const asks = () => [...pending].map(([key, { params }]) => ({ key, params }))

  return {
    asks,
    /** Resolves with the open questions as soon as there is at least one. */
    asked(): Promise<ReturnType<typeof asks>> {
      if (pending.size) return Promise.resolve(asks())
      return new Promise((resolve) => waiting.add(() => resolve(asks())))
    },
    /** Queues one question; rejects when it is refused, aborted or left unanswered. */
    elicit(params: Params, signal?: AbortSignal): Promise<Answer> {
      const key = `ask_${++count}`
      const answered = Promise.withResolvers<Answer>()
      const answer = (value?: Answer) => {
        if (!pending.delete(key)) return
        clearTimeout(timer)
        signal?.removeEventListener("abort", refuse)
        if (value === undefined) answered.reject(new Error("The question was not answered"))
        else answered.resolve(value)
      }
      const refuse = () => answer()
      const timer = setTimeout(refuse, timeoutMs)
      timer.unref?.()
      pending.set(key, { params, answer })
      if (signal?.aborted) refuse()
      else signal?.addEventListener("abort", refuse, { once: true })
      if (pending.has(key)) {
        waiting.forEach((wake) => wake())
        waiting.clear()
      }
      return answered.promise
    },
    /** Answers one open question; no value refuses it. */
    answer(key: string, value?: Answer) {
      pending.get(key)?.answer(value)
    },
    listen(next: typeof sink) {
      sink = next
    },
    /** A progress target that follows the waiting request, under that request's own token. */
    progress: {
      token: 0 as string | number,
      send: async (notification: Notification) => {
        if (!sink) return
        await sink.send({ ...notification, params: { ...notification.params, progressToken: sink.token } })
      },
    },
  }
}
