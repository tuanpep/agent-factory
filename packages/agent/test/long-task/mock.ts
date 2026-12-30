export * as Mock from "./mock"

/**
 * A stand-in for an OpenAI-compatible endpoint, to run `eval:long-task` with no key and no cost. It answers with the
 * scripted model, so its figures say nothing about a real model: never record them as a baseline.
 *
 * bun test/long-task/mock.ts            # listens on http://127.0.0.1:4010/v1
 * XONE_EVAL_API_KEY=mock bun run eval:long-task -- --provider openai --model mock --base-url http://127.0.0.1:4010/v1 \
 *   --max-cost 5 --input-price 1 --output-price 1
 *
 * For a real service, replace the key, `--model`, `--base-url` and the two prices (US dollars per million tokens).
 */
import type { Model } from "../../src/model"
import { Prompts } from "../../src/prompts"
import { Scripted } from "./scripted"

type Wire = { role: string; content: string | null }

export function serve(port = 0) {
  const state = { model: Scripted.create() }
  return Bun.serve({
    hostname: "127.0.0.1",
    port,
    routes: {
      "/v1/chat/completions": {
        async POST(request) {
          const body = (await request.json()) as { model: string; messages: Wire[] }
          // The scripted model counts its calls, so each trial needs its own. A trial's first request has no reply yet.
          const first =
            body.messages[0]?.content !== Prompts.COMPACTION &&
            body.messages.every((message) => message.role === "system" || message.role === "user")
          if (first) state.model = Scripted.create()
          // The scripted model reads only roles and text, which the wire shape shares.
          const reply = await state.model.generate({ messages: body.messages as Model.Message[] })
          const message = reply.message
          return Response.json({
            id: "mock",
            object: "chat.completion",
            created: 0,
            model: body.model,
            choices: [
              {
                index: 0,
                finish_reason: reply.finishReason,
                message: {
                  role: "assistant",
                  content: message.content,
                  tool_calls: message.toolCalls?.map((call) => ({
                    id: call.id,
                    type: "function",
                    function: { name: call.name, arguments: call.arguments },
                  })),
                },
              },
            ],
            usage: {
              prompt_tokens: reply.usage?.input ?? 0,
              completion_tokens: reply.usage?.output ?? 0,
              total_tokens: reply.usage?.total ?? 0,
            },
          })
        },
      },
    },
  })
}

if (import.meta.main) console.log(`Mock provider on ${serve(4010).url}v1`)
