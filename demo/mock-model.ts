// Deterministic OpenAI-compatible Chat Completions server for the Yellow Duck demo.
// It calls get_current_time or write_file when the demo agent offers them, then answers from the tool result.
// No network or API key is needed: point a Studio model provider at http://127.0.0.1:${DEMO_MODEL_PORT}/v1.

const hostname = process.env.DEMO_MODEL_HOST ?? "127.0.0.1"
const port = Number(process.env.DEMO_MODEL_PORT ?? 4010)
const defaultModel = process.env.DEMO_MODEL ?? "demo-chat"

type WireTool = { type?: string; name?: string; function?: { name?: string } }
type WireCall = { id?: string; function?: { name?: string; arguments?: string } }
type WireMessage = {
  role?: string
  content?: unknown
  tool_calls?: WireCall[]
  tool_call_id?: string
}
type RequestBody = { model?: string; messages?: WireMessage[]; tools?: WireTool[]; stream?: boolean }
type Reply = { text?: string; tool?: { name: string; arguments: Record<string, unknown> } }

let completions = 0
let callSequence = 0

const server = Bun.serve({
  hostname,
  port,
  async fetch(request) {
    const url = new URL(request.url)
    if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/health"))
      return Response.json({ ok: true, model: defaultModel })
    if (request.method !== "POST" || !url.pathname.endsWith("/chat/completions"))
      return new Response("Not found", { status: 404 })

    const body = await request.json().catch(() => undefined)
    if (!body || typeof body !== "object" || Array.isArray(body))
      return Response.json({ error: { message: "Expected a JSON Chat Completions request" } }, { status: 400 })

    const input = body as RequestBody
    const model = typeof input.model === "string" && input.model ? input.model : defaultModel
    const reply = decide(input)
    const id = `chatcmpl-demo-${Date.now().toString(36)}-${++completions}`
    const toolCallId = `call_demo_${++callSequence}`
    const created = Math.floor(Date.now() / 1000)
    const usage = estimateUsage(input, reply)
    log(model, reply)
    return input.stream
      ? streamResponse(id, created, model, reply, toolCallId, usage)
      : Response.json(completion(id, created, model, reply, toolCallId, usage))
  },
})

console.log(`Demo model listening on ${server.url.origin}/v1 (OpenAI-compatible, default model ${defaultModel})`)

process.once("SIGINT", () => void stop())
process.once("SIGTERM", () => void stop())

function stop() {
  server.stop(true)
  process.exit(0)
}

function decide(body: RequestBody): Reply {
  const messages = Array.isArray(body.messages) ? body.messages : []
  const tools = (body.tools ?? []).map((tool) => tool.function?.name ?? tool.name ?? "").filter(Boolean)
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => textOf(message.content))
    .join("\n")

  // Session title requests use a separate system prompt; answer with a short plain title, never a tool call.
  if (system.includes("You write the title of a chat session")) {
    const task = textOf(lastOf(messages, "user")?.content).replace(/\s+/g, " ").trim()
    return { text: task ? task.slice(0, 60) : "Demo chat" }
  }

  const last = messages.at(-1)
  if (last?.role === "tool") return answerFromTool(messages, last)
  if (last?.role !== "user") return { text: "This is the Yellow Duck demo assistant." }

  const prompt = textOf(last.content)
  if (/\b(write|save|note|file)\b/i.test(prompt)) {
    const writeTool = tools.find((name) => name.includes("write_file"))
    if (writeTool) {
      const filename = prompt.match(/([\w.-]+\.(?:md|txt|json|ya?ml))/i)?.[1] ?? "demo-note.md"
      return {
        tool: {
          name: writeTool,
          arguments: {
            filename,
            content: `# Demo note\n\nWritten by the Yellow Duck demo assistant.\n\nRequest: ${prompt}\n`,
          },
        },
      }
    }
  }

  if (/\b(time|date|today|clock|hour)\b/i.test(prompt)) {
    const clockTool = tools.find((name) => name.includes("get_current_time"))
    if (clockTool) return { tool: { name: clockTool, arguments: {} } }
  }

  return {
    text: 'This is the Yellow Duck demo assistant. Ask **What time is it?** or **Write a demo note to demo-note.md**.',
  }
}

function answerFromTool(messages: WireMessage[], last: WireMessage): Reply {
  const assistant = [...messages]
    .reverse()
    .find((message) => message.role === "assistant" && (message.tool_calls?.length ?? 0) > 0)
  const call =
    assistant?.tool_calls?.find((entry) => entry.id === last.tool_call_id) ?? assistant?.tool_calls?.at(-1)
  const name = call?.function?.name ?? "tool"
  const output = textOf(last.content)

  if (name.includes("get_current_time")) {
    const parsed = parseObject(output)
    const local = typeof parsed?.local === "string" ? parsed.local : output
    const zone = typeof parsed?.timeZone === "string" ? parsed.timeZone : ""
    const iso = typeof parsed?.iso === "string" ? parsed.iso : ""
    return {
      text: [
        `The current time is ${local}.`,
        zone || iso ? "" : undefined,
        zone ? `\n\nTime zone: ${zone}` : undefined,
        iso ? `\n\nISO: ${iso}` : undefined,
      ]
        .filter((line) => line !== undefined)
        .join(""),
    }
  }

  if (name.includes("write_file")) {
    const parsed = parseObject(output)
    const filename = typeof parsed?.filename === "string" ? parsed.filename : "the file"
    return {
      text: `Saved **${filename}** to the session workspace. Open “Files from this run” to download it.`,
    }
  }

  return { text: `The ${name} tool returned: ${output.slice(0, 500)}` }
}

function completion(
  id: string,
  created: number,
  model: string,
  reply: Reply,
  toolCallId: string,
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number },
) {
  return {
    id,
    object: "chat.completion",
    created,
    model,
    choices: [
      {
        index: 0,
        message: reply.tool
          ? {
              role: "assistant",
              content: null,
              tool_calls: [
                {
                  id: toolCallId,
                  type: "function",
                  function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.arguments) },
                },
              ],
            }
          : { role: "assistant", content: reply.text ?? "" },
        finish_reason: reply.tool ? "tool_calls" : "stop",
      },
    ],
    usage,
  }
}

function streamResponse(
  id: string,
  created: number,
  model: string,
  reply: Reply,
  toolCallId: string,
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number },
) {
  const chunk = (choices: unknown[]) =>
    `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices })}\n\n`
  const events: string[] = []
  events.push(
    chunk([
      {
        index: 0,
        delta: { role: "assistant", content: reply.tool ? null : "" },
        finish_reason: null,
      },
    ]),
  )
  if (reply.tool) {
    events.push(
      chunk([
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: toolCallId,
                type: "function",
                function: { name: reply.tool.name, arguments: JSON.stringify(reply.tool.arguments) },
              },
            ],
          },
          finish_reason: null,
        },
      ]),
    )
    events.push(chunk([{ index: 0, delta: {}, finish_reason: "tool_calls" }]))
  } else {
    for (const piece of pieces(reply.text ?? ""))
      events.push(chunk([{ index: 0, delta: { content: piece }, finish_reason: null }]))
    events.push(chunk([{ index: 0, delta: {}, finish_reason: "stop" }]))
  }
  events.push(`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices: [], usage })}\n\n`)
  events.push("data: [DONE]\n\n")
  return new Response(events.join(""), {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    },
  })
}

function pieces(text: string) {
  if (!text) return [""]
  const size = Math.max(1, Math.ceil(text.length / 4))
  return Array.from({ length: Math.ceil(text.length / size) }, (_, index) =>
    text.slice(index * size, (index + 1) * size),
  )
}

function estimateUsage(
  body: RequestBody,
  reply: Reply,
) {
  const prompt = JSON.stringify(body.messages ?? []).length
  const output = reply.tool ? JSON.stringify(reply.tool) : (reply.text ?? "")
  const input = Math.max(1, Math.ceil(prompt / 4))
  const completion = Math.max(1, Math.ceil(output.length / 4))
  return { prompt_tokens: input, completion_tokens: completion, total_tokens: input + completion }
}

function lastOf(messages: WireMessage[], role: string) {
  return [...messages].reverse().find((message) => message.role === role)
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content
  if (!Array.isArray(content)) return ""
  return content
    .map((part) => {
      if (typeof part === "string") return part
      if (part && typeof part === "object" && "text" in part) return String((part as { text: unknown }).text)
      return ""
    })
    .filter(Boolean)
    .join(" ")
}

function parseObject(value: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined
  } catch {
    return undefined
  }
}

function log(model: string, reply: Reply) {
  const detail = reply.tool
    ? `tool ${reply.tool.name} ${JSON.stringify(reply.tool.arguments)}`
    : `text ${JSON.stringify((reply.text ?? "").slice(0, 80))}`
  console.log(`[demo-model] ${model} -> ${detail}`)
}
