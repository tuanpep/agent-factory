import { describe, expect, test } from "bun:test"

import { Agent } from "../src/agent"
import type { Config } from "../src/config"
import { Host } from "../src/host"
import { Store } from "../src/store"

const config: Config.Resolved = {
  databaseURL: "postgres://unused",
  files: { endpoint: "http://unused", bucket: "unused", accessKeyId: "", secretAccessKey: "" },
  directory: "/tmp",
  port: 0,
}

describe("Host.modelFor", () => {
  test("resolves settings for an overridden model so its price sets usage cost", async () => {
    const seen: string[] = []
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      async fetch(request) {
        const body = (await request.json()) as { model?: string }
        seen.push(body.model ?? "")
        return Response.json({
          id: "chatcmpl-1",
          object: "chat.completion",
          created: 0,
          model: body.model,
          choices: [{ index: 0, message: { role: "assistant", content: "Done." }, finish_reason: "stop" }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        })
      },
    })
    const host = Host.create(
      config,
      Agent.registry([Agent.define({ name: "judged", description: "Judged.", prompt: "Help.", tools: [] })]),
      {
        store: Store.memory(),
        settings: (choice) => ({
          maxTokens: 100,
          retry: { attempts: 0, baseMs: 0, maxMs: 0 },
          permission: {},
          permissionTimeoutSeconds: 60,
          compaction: { triggerTokens: 1000, keepRecent: 1 },
          toolOutputMaxChars: 1000,
          repeatLimit: 3,
          recovery: { leaseSeconds: 60, maxResumes: 1 },
          provider: {
            model: choice?.model ?? "agent-model",
            apiKey: "test-key",
            baseURL: `${server.url}v1`,
            price:
              choice?.model === "judge-model"
                ? { inputPerMTok: 1_000_000, outputPerMTok: 2_000_000 }
                : { inputPerMTok: 10_000_000, outputPerMTok: 20_000_000 },
          },
        }),
      },
    )
    try {
      const model = host.modelFor({ provider: "prv_1", model: "agent-model" }, "judge-model")
      expect(model.id).toBe("judge-model")
      const response = await model.generate({ messages: [{ role: "user", content: "go" }] })
      expect(seen).toEqual(["judge-model"])
      expect(response.usage?.cost).toBeCloseTo((10 * 1_000_000 + 5 * 2_000_000) / 1_000_000, 10)
    } finally {
      server.stop(true)
    }
  })
})
