export * as Sse from "./sse"

/** Frames one server-sent event. `id` lets a reconnecting client say where it left off. */
export function encode(event: string, data: unknown, id?: number) {
  return `${id === undefined ? "" : `id: ${id}\n`}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`
}

/** A comment line: keeps proxies from closing an idle stream. */
export const heartbeat = ": ping\n\n"

/**
 * Incremental parser for a text/event-stream body. Feed it decoded chunks; it returns the `data`
 * payload of every complete event, in order. Comments are skipped.
 */
export function parser() {
  let buffer = ""
  return function push(chunk: string) {
    buffer += chunk.replace(/\r\n/g, "\n")
    const blocks = buffer.split("\n\n")
    buffer = blocks.pop() ?? ""
    return blocks
      .map((block) =>
        block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n"),
      )
      .filter((data) => data !== "")
  }
}
