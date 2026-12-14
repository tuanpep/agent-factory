export * as EventFeed from "./event-feed"

import { Api } from "@xone/contracts/api"
import { Sse } from "@xone/contracts/sse"

/**
 * A server-sent events response. `start` gets a send function (live-only events pass no `id`) and a signal that aborts when the client
 * goes away. Bun reports a disconnect mid-stream by cancelling the stream rather than through
 * `req.signal`, so both feed one signal. Disconnecting only stops this stream: the run goes on.
 */
export function response(
  req: Request,
  start: (send: (data: unknown, id?: number) => void, disconnected: AbortSignal) => Promise<void>,
) {
  const encoder = new TextEncoder()
  const disconnect = new AbortController()
  req.signal.addEventListener("abort", () => disconnect.abort(), { once: true })
  const state = { open: true }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const write = (text: string) => {
        if (state.open) controller.enqueue(encoder.encode(text))
      }
      const heartbeat = setInterval(() => write(Sse.heartbeat), 15_000)
      await start((data, id) => write(Sse.encode(Api.STREAM_EVENT, data, id)), disconnect.signal).finally(() => {
        clearInterval(heartbeat)
        if (!state.open) return
        state.open = false
        controller.close()
      })
    },
    cancel() {
      state.open = false
      disconnect.abort()
    },
  })

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      // no-transform stops proxies, including the Next.js rewrite, from buffering the stream.
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  })
}
