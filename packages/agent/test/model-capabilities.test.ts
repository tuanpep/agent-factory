import { afterAll, describe, expect, test } from "bun:test"

import type { Provider } from "@xone/contracts/provider"

import { Model } from "../src/model"
import { AnthropicModel } from "../src/model/anthropic"
import { ModelCapabilities } from "../src/model/capabilities"
import { OpenAIModel } from "../src/model/openai"

describe("model capability records", () => {
  test("gives an unknown model safe defaults, whatever its name suggests", () => {
    expect(ModelCapabilities.resolve("openai-compatible", "gpt-4.1-vision")).toEqual({
      thinking: "none",
      efforts: [],
      vision: false,
      structuredOutput: false,
    })
    expect(ModelCapabilities.resolve("anthropic", "claude-opus-9")).toEqual({
      thinking: "none",
      efforts: [],
      vision: true,
      structuredOutput: false,
    })
  })

  test("knows published limits by exact ID, and lets the provider record over them", () => {
    expect(ModelCapabilities.resolve("anthropic", "claude-haiku-4-5")).toMatchObject({
      thinking: "budget",
      contextTokens: 200_000,
      maxOutputTokens: 64_000,
    })
    expect(ModelCapabilities.resolve("anthropic", "claude-sonnet-4-6").efforts).not.toContain("xhigh")
    expect(
      ModelCapabilities.of(
        {
          kind: "anthropic",
          pricing: { "claude-opus-5-6": { inputPerMTok: 1, outputPerMTok: 1, contextTokens: 500_000 } },
          capabilities: { "claude-opus-5-6": { maxOutputTokens: 1_000 } },
        },
        "claude-opus-5-6",
      ),
    ).toMatchObject({ thinking: "adaptive", contextTokens: 500_000, maxOutputTokens: 1_000 })
  })
})

describe("adapters follow the capability record", () => {
  const seen: Record<string, unknown>[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      seen.push((await request.json()) as Record<string, unknown>)
      return new URL(request.url).pathname.endsWith("/messages")
        ? Response.json({
            id: "msg_1",
            type: "message",
            role: "assistant",
            model: "m",
            content: [{ type: "text", text: "ok" }],
            stop_reason: "end_turn",
            usage: { input_tokens: 1, output_tokens: 1 },
          })
        : Response.json({
            id: "c",
            object: "chat.completion",
            created: 0,
            model: "m",
            choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "ok" } }],
          })
    },
  })
  afterAll(() => server.stop(true))

  const options = { apiKey: "k", baseURL: `${server.url}v1`, model: "m", maxTokens: 5_000 }
  const request: Model.Request = { messages: [{ role: "user", content: "hi" }] }
  const record = (recorded: Provider.CapabilityOverride) =>
    ModelCapabilities.resolve("openai-compatible", "m", recorded)
  const sent = async (model: Model.Info) => {
    await model.generate(request)
    return seen.at(-1)!
  }

  test("lowers the output limit and sends effort and thinking only where the record allows", async () => {
    const capabilities = record({ thinking: "adaptive", efforts: ["low"], maxOutputTokens: 100 })
    expect(
      await sent(AnthropicModel.create({ ...options, capabilities, effort: "low", thinking: 2_000 })),
    ).toMatchObject({ max_tokens: 100, thinking: { type: "adaptive" }, output_config: { effort: "low" } })
    expect(await sent(OpenAIModel.create({ ...options, capabilities, effort: "low" }))).toMatchObject({
      max_completion_tokens: 100,
      reasoning_effort: "low",
    })

    const unknown = [
      await sent(AnthropicModel.create({ ...options, effort: "low", thinking: 2_000 })),
      await sent(OpenAIModel.create({ ...options, effort: "low" })),
    ]
    for (const body of unknown) {
      expect(body).not.toHaveProperty("thinking")
      expect(body).not.toHaveProperty("output_config")
      expect(body).not.toHaveProperty("reasoning_effort")
    }
  })

  test("asks for a JSON schema only where the record says the model can be held to one", async () => {
    const schema = { type: "object", properties: {}, required: [], additionalProperties: false }
    const outputSchema = { name: "verdict", schema }
    const bodies = async (capabilities: Provider.Capabilities) => {
      const models = [
        AnthropicModel.create({ ...options, capabilities }),
        OpenAIModel.create({ ...options, capabilities }),
      ]
      const found: Record<string, unknown>[] = []
      for (const model of models) {
        await model.generate({ ...request, outputSchema })
        found.push(seen.at(-1)!)
      }
      return found
    }
    const [anthropic, openai] = await bodies(record({ structuredOutput: true }))
    expect(anthropic).toMatchObject({ output_config: { format: { type: "json_schema", schema } } })
    expect(openai).toMatchObject({
      response_format: { type: "json_schema", json_schema: { name: "verdict", strict: true, schema } },
    })
    for (const body of await bodies(record({}))) {
      expect(body).not.toHaveProperty("output_config")
      expect(body).not.toHaveProperty("response_format")
    }
  })

  test("sends a thinking budget to a model that takes one", async () => {
    const capabilities = record({ thinking: "budget" })
    expect(await sent(AnthropicModel.create({ ...options, capabilities, thinking: 2_000 }))).toMatchObject({
      thinking: { type: "enabled", budget_tokens: 2_000 },
    })
  })

  test("gives an Anthropic model without vision the extracted text", async () => {
    await AnthropicModel.create({ ...options, capabilities: record({ vision: false }) }).generate({
      messages: [{ role: "user", content: [{ type: "image", artifactID: "art_1" }] }],
      attachments: { read: async () => ({ filename: "a.png", mediaType: "image/png", bytes: new Uint8Array([1]) }) },
    })
    expect(JSON.stringify(seen.at(-1))).toContain("No text could be extracted.")
    expect(JSON.stringify(seen.at(-1))).not.toContain("base64")
  })
})
