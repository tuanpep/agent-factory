import { describe, expect, test } from "bun:test"

import { AgentSpec } from "../src/agent-spec"
import { Api } from "../src/api"
import { Client } from "../src/client"
import { Id } from "../src/id"
import { Provider } from "../src/provider"

const now = "2026-01-01T00:00:00.000Z"
const providerID = "prv_00000000-0000-7000-8000-000000000001"

describe("Provider contracts", () => {
  test("Id.Provider uses the prv prefix and validates IDs", () => {
    expect(Id.prefixes.provider).toBe("prv")
    expect(Id.Provider.safeParse(Id.create("provider")).success).toBe(true)
    expect(Id.Provider.safeParse(providerID).success).toBe(true)
    expect(Id.Provider.safeParse(Id.create("agent")).success).toBe(false)
  })

  test("keeps an optional context window with a model's price", () => {
    const info = {
      id: providerID,
      name: "P",
      models: ["m"],
      createdAt: now,
      updatedAt: now,
    }
    expect(
      Provider.Info.parse({
        ...info,
        pricing: { m: { inputPerMTok: 1, outputPerMTok: 2, contextTokens: 128_000 } },
      }).pricing?.m?.contextTokens,
    ).toBe(128_000)
    expect(
      Provider.Info.safeParse({ ...info, pricing: { m: { inputPerMTok: 1, outputPerMTok: 2, contextTokens: 0 } } })
        .success,
    ).toBe(false)
  })

  test("validates names, model lists, base URLs and API keys", () => {
    expect(
      Provider.CreateInput.parse({
        name: "  OpenAI  ",
        models: ["  gpt-4.1-mini ", "gpt-4.1"],
        baseUrl: " https://api.openai.com/v1 ",
        apiKey: "sk-valid-secret",
      }),
    ).toEqual({
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-valid-secret",
    })
    expect(Provider.CreateInput.safeParse({ name: " ", models: ["m"], apiKey: "sk-valid-secret" }).success).toBe(false)
    expect(
      Provider.CreateInput.safeParse({ name: "n".repeat(101), models: ["m"], apiKey: "sk-valid-secret" }).success,
    ).toBe(false)
    expect(Provider.CreateInput.safeParse({ name: "p", models: [], apiKey: "sk-valid-secret" }).success).toBe(false)
    expect(Provider.CreateInput.safeParse({ name: "p", models: [" "], apiKey: "sk-valid-secret" }).success).toBe(false)
    expect(
      Provider.CreateInput.safeParse({ name: "p", models: ["m".repeat(201)], apiKey: "sk-valid-secret" }).success,
    ).toBe(false)
    expect(Provider.CreateInput.safeParse({ name: "p", models: ["m", "m"], apiKey: "sk-valid-secret" }).success).toBe(
      false,
    )
    expect(
      Provider.CreateInput.safeParse({
        name: "p",
        models: Array.from({ length: 101 }, (_, i) => `m${i}`),
        apiKey: "sk-valid-secret",
      }).success,
    ).toBe(false)
    for (const baseUrl of [
      "ftp://example.com/v1",
      "https://example.com/v1?x=1",
      "https://example.com/v1#frag",
      "https://user:pass@example.com/v1",
      "https://user@example.com/v1",
      "not a url",
      `https://example.com/${"a".repeat(2048)}`,
    ]) {
      expect(
        Provider.CreateInput.safeParse({ name: "p", models: ["m"], baseUrl, apiKey: "sk-valid-secret" }).success,
      ).toBe(false)
    }
    expect(Provider.CreateInput.safeParse({ name: "p", models: ["m"], apiKey: "short" }).success).toBe(false)
    expect(Provider.CreateInput.safeParse({ name: "p", models: ["m"] }).success).toBe(false)
    expect(Provider.UpdateInput.parse({ name: "p", models: ["m"], revision: 1 })).toEqual({
      name: "p",
      models: ["m"],
      revision: 1,
    })
    expect(
      Provider.UpdateInput.parse({ name: "p", models: ["m"], apiKey: "sk-valid-secret", revision: 1 }).apiKey,
    ).toBe("sk-valid-secret")
    expect(Provider.UpdateInput.safeParse({ name: "p", models: ["m"], apiKey: "short", revision: 1 }).success).toBe(
      false,
    )
    expect(Provider.UpdateInput.safeParse({ name: "p", models: ["m"] }).success).toBe(false)
  })

  test("Info has no API key and strips unknown fields", () => {
    const info = Provider.Info.parse({
      id: providerID,
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      baseUrl: "https://api.openai.com/v1",
      createdAt: now,
      updatedAt: now,
      apiKey: "sk-must-not-leak",
    })
    expect(info).toEqual({
      id: providerID,
      name: "OpenAI",
      kind: "openai-compatible",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      baseUrl: "https://api.openai.com/v1",
      createdAt: now,
      updatedAt: now,
    })
    expect(JSON.stringify(info)).not.toContain("sk-must-not-leak")
    expect(
      Provider.Info.parse({
        id: providerID,
        name: "OpenAI",
        models: ["gpt-4.1-mini"],
        createdAt: now,
        updatedAt: now,
      }),
    ).not.toHaveProperty("baseUrl")
  })

  test("kind defaults to openai-compatible, accepts anthropic, and prices may cover cache writes", () => {
    expect(Provider.Info.parse({ id: providerID, name: "p", models: ["m"], createdAt: now, updatedAt: now }).kind).toBe(
      "openai-compatible",
    )
    expect(Provider.CreateInput.parse({ name: "p", models: ["m"], apiKey: "sk-valid-secret" }).kind).toBeUndefined()
    expect(
      Provider.CreateInput.parse({ name: "p", models: ["m"], kind: "anthropic", apiKey: "sk-valid-secret" }).kind,
    ).toBe("anthropic")
    expect(Provider.Input.safeParse({ name: "p", models: ["m"], kind: "gemini" }).success).toBe(false)
    expect(
      Provider.Price.parse({
        inputPerMTok: 3,
        outputPerMTok: 15,
        cachedPerMTok: 0.3,
        cacheWritePerMTok: 3.75,
      }),
    ).toEqual({ inputPerMTok: 3, outputPerMTok: 15, cachedPerMTok: 0.3, cacheWritePerMTok: 3.75 })
    expect(Provider.Price.safeParse({ inputPerMTok: 3, outputPerMTok: 15, cacheWritePerMTok: -1 }).success).toBe(false)
  })

  test("agent specs round-trip their selected provider and model", () => {
    const spec = AgentSpec.Info.parse({
      id: "agt_00000000-0000-7000-8000-000000000001",
      name: "researcher",
      provider: providerID,
      model: "gpt-4.1-mini",
    })
    expect(spec.provider).toBe(providerID)
    expect(spec.model).toBe("gpt-4.1-mini")
    expect(
      AgentSpec.Info.safeParse({
        id: "agt_00000000-0000-7000-8000-000000000001",
        name: "researcher",
        provider: "not-a-provider",
      }).success,
    ).toBe(false)
    expect(
      AgentSpec.Info.safeParse({
        id: "agt_00000000-0000-7000-8000-000000000001",
        name: "researcher",
        model: " ",
      }).success,
    ).toBe(false)
    expect(
      AgentSpec.Info.parse({
        id: "agt_00000000-0000-7000-8000-000000000001",
        name: "researcher",
      }),
    ).not.toHaveProperty("provider")
  })

  test("routes and client cover provider CRUD", async () => {
    expect(Api.routes.provider.list).toMatchObject({ method: "GET", path: "/api/providers" })
    expect(Api.routes.provider.create).toMatchObject({ method: "POST", path: "/api/providers" })
    expect(Api.routes.provider.get).toMatchObject({ method: "GET", path: "/api/providers/:providerID" })
    expect(Api.routes.provider.update).toMatchObject({ method: "PUT", path: "/api/providers/:providerID" })
    expect(Api.routes.provider.remove).toMatchObject({ method: "DELETE", path: "/api/providers/:providerID" })

    const requests: { method: string; url: string; body: string | null }[] = []
    const info = Provider.Detail.parse({
      id: providerID,
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      createdAt: now,
      updatedAt: now,
      revision: 1,
    })
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url)
      requests.push({
        method: init?.method ?? "GET",
        url: url.href,
        body: typeof init?.body === "string" ? init.body : null,
      })
      if (url.pathname === "/api/providers" && (init?.method ?? "GET") === "GET") return Response.json([info])
      if (url.pathname === "/api/providers" && init?.method === "POST") return Response.json(info, { status: 201 })
      if (url.pathname.endsWith("/api/providers") && init?.method === "DELETE")
        return new Response(null, { status: 204 })
      if (url.pathname.includes("/api/providers/") && init?.method === "DELETE")
        return new Response(null, { status: 204 })
      return Response.json(info)
    }) as typeof globalThis.fetch
    const client = Client.create({ baseUrl: "http://test.local", fetch })
    expect(await client.provider.list()).toEqual([info])
    expect(
      await client.provider.create({ name: "OpenAI", models: ["gpt-4.1-mini", "gpt-4.1"], apiKey: "sk-valid-secret" }),
    ).toEqual(info)
    expect(await client.provider.get(providerID)).toEqual(info)
    expect(await client.provider.update(providerID, { name: "OpenAI", models: ["gpt-4.1"], revision: 1 })).toEqual(info)
    await client.provider.remove(providerID)
    expect(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`)).toEqual([
      "GET /api/providers",
      "POST /api/providers",
      `GET /api/providers/${providerID}`,
      `PUT /api/providers/${providerID}`,
      `DELETE /api/providers/${providerID}`,
    ])
    expect(JSON.parse(requests[1]!.body!)).toMatchObject({
      name: "OpenAI",
      models: ["gpt-4.1-mini", "gpt-4.1"],
      apiKey: "sk-valid-secret",
    })
  })
})
