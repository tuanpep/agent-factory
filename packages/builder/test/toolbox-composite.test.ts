import { describe, expect, test } from "bun:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"

import { Config } from "@xone/agent/config"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import { Settings } from "@xone/contracts/settings"
import { Toolbox } from "@xone/contracts/toolbox"

import { AgentStore } from "../src/agent-store"
import { Builder } from "../src/builder"
import { FileStore } from "../src/file-store"
import { RegistryStore } from "../src/registry-store"
import { ToolboxManifest } from "../src/toolbox-manifest"
import { ToolboxSemver } from "../src/toolbox-semver"
import { ToolboxStore } from "../src/toolbox-store"

const admin: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

function parameters(properties: Record<string, unknown>, required = Object.keys(properties)) {
  return { type: "object", additionalProperties: false, required, properties }
}

async function setup(script: ScriptedModel.Reply[] = []) {
  const directory = await mkdtemp(path.join(tmpdir(), "xone-composite-"))
  const config = await Config.load({ directory })
  const registry = RegistryStore.memory()
  await registry.setSettings(
    Settings.Info.parse({
      permission: { "*": "allow" },
      egress: { approvedInternalHosts: ["127.0.0.1"] },
    }),
    (await registry.state()).settings.revision,
  )
  const builder = await Builder.create(config, {
    newInstallMode: "observe",
    agents: AgentStore.memory(),
    registry,
    files: FileStore.memory(),
    toolboxes: ToolboxStore.memory(),
    env: {},
    native: { workspaceDir: path.join(directory, "workspace") },
    runs: Store.memory(),
    model: ScriptedModel.create(script).model,
  })
  return {
    builder,
    async [Symbol.asyncDispose]() {
      await builder.close()
      await rm(directory, { recursive: true, force: true })
    },
  }
}

function serve() {
  const seen: { url: string; body: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request) {
      const url = new URL(request.url)
      const body = request.method === "GET" ? "" : await request.text()
      seen.push({ url: request.url, body })
      if (url.pathname.startsWith("/bookings/"))
        return Response.json({ status: "CONFIRMED", itinerary: { origin: "BKK" } })
      if (url.pathname === "/search") return Response.json({ offers: [{ fareId: "fare_9" }] })
      return new Response("missing", { status: 404 })
    },
  })
  return { server, seen, url: `http://127.0.0.1:${server.port}` }
}

function spec(baseUrl: string, composites: unknown[] = []) {
  return Toolbox.Input.parse({
    name: "travel",
    prefix: "travel",
    sources: [
      {
        type: "api",
        baseUrl,
        allowHosts: ["127.0.0.1"],
        operations: [
          {
            name: "get_booking",
            description: "Load one booking.",
            method: "GET",
            path: "/bookings/{booking_id}",
            parameters: parameters({ booking_id: { type: "string", description: "Booking ID" } }),
            risk: "read",
          },
          {
            name: "search_flights",
            description: "Search flights.",
            method: "GET",
            path: "/search",
            parameters: parameters({ origin: { type: "string", description: "Origin" } }),
            risk: "read",
          },
        ],
      },
    ],
    composites,
  })
}

const lookup = {
  name: "lookup_trip",
  description: "Load a booking and search matching flights.",
  parameters: parameters({ bookingID: { type: "string", description: "Booking ID" } }),
  steps: [
    {
      id: "booking",
      operation: "get_booking",
      input: { booking_id: { input: "$.bookingID" } },
      successCriteria: [{ path: "$.status", equals: "CONFIRMED" }],
    },
    {
      id: "search",
      operation: "search_flights",
      input: { origin: { step: "booking", output: "$.itinerary.origin" } },
    },
  ],
  output: { fareId: { step: "search", output: "$.offers[0].fareId" } },
}

describe("toolbox composites", () => {
  test("validates, compiles, publishes and runs a composite through the toolbox catalog", async () => {
    const api = serve()
    await using ctx = await setup([
      { calls: [{ name: "travel_lookup_trip", arguments: { bookingID: "bk_1" } }] },
      { text: "Looked up the trip." },
    ])
    try {
      const created = await ctx.builder.toolboxes.create(spec(api.url, [lookup]), admin)
      if (!("detail" in created)) throw new Error(JSON.stringify(created))
      const validation = ctx.builder.toolboxes.validate(created.detail.id)
      expect(validation?.ok).toBe(true)
      expect(validation?.tools.map((tool) => tool.toolName)).toContain("travel_lookup_trip")
      const published = await ctx.builder.toolboxes.publish(created.detail.id, {}, admin)
      if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
      expect(ctx.builder.toolboxes.list().find((entry) => entry.id === created.detail.id)?.publishedOperations).toEqual(
        ["get_booking", "search_flights", "lookup_trip"],
      )
      const catalog = ctx.builder.catalogTools().find((tool) => tool.name === "travel_lookup_trip")
      expect(catalog?.risk).toBe("read")
      expect(catalog?.steps).toEqual([
        { id: "booking", operation: "get_booking", risk: "read" },
        { id: "search", operation: "search_flights", risk: "read" },
      ])
      const agent = await ctx.builder.agents.create(
        AgentSpec.Input.parse({
          name: "traveler",
          prompt: "Look up the trip.",
          tools: [{ toolbox: created.detail.id, version: published.detail.publishedVersion!, tools: ["lookup_trip"] }],
        }),
        admin,
      )
      if (!("spec" in agent)) throw new Error(JSON.stringify(agent))
      const compiled = ctx.builder.engine.agents.get(agent.spec.id)!
      const tool = compiled.tools.find((entry) => entry.name === "travel_lookup_trip")
      expect(tool?.pin).toMatchObject({
        toolboxID: created.detail.id,
        toolboxVersion: published.detail.publishedVersion,
        toolName: "travel_lookup_trip",
      })
      const run = await ctx.builder.engine.run({ task: "look up booking bk_1", agentID: agent.spec.id })
      expect(run.status).toBe("completed")
      expect(run.answer).toBe("Looked up the trip.")
      expect(api.seen.map((entry) => new URL(entry.url).pathname)).toEqual(["/bookings/bk_1", "/search"])
    } finally {
      api.server.stop(true)
    }
  })

  test("refuses unknown operations, collisions, forward references and missing mappings", async () => {
    const api = serve()
    await using ctx = await setup()
    try {
      const unknown = await ctx.builder.toolboxes.create(
        spec(api.url, [
          {
            name: "broken",
            description: "Calls an unknown operation.",
            steps: [{ id: "one", operation: "missing" }],
          },
        ]),
        admin,
      )
      expect(unknown).toMatchObject({
        errors: [{ path: ["composites", 0, "steps", 0, "operation"], message: "Unknown operation 'missing'" }],
      })
      const collision = await ctx.builder.toolboxes.create(
        spec(api.url, [
          {
            name: "get_booking",
            description: "Uses the same compiled name as a base operation.",
            steps: [{ id: "one", operation: "search_flights", input: { origin: { const: "BKK" } } }],
          },
        ]),
        admin,
      )
      expect(JSON.stringify(collision)).toContain("already a tool")
      const forward = await ctx.builder.toolboxes.create(
        spec(api.url, [
          {
            name: "forward",
            description: "Reads a later step.",
            parameters: parameters({ bookingID: { type: "string", description: "Booking ID" } }),
            steps: [
              {
                id: "search",
                operation: "search_flights",
                input: { origin: { step: "booking", output: "$.itinerary.origin" } },
              },
              {
                id: "booking",
                operation: "get_booking",
                input: { booking_id: { input: "$.bookingID" } },
              },
            ],
          },
        ]),
        admin,
      )
      expect(JSON.stringify(forward)).toContain("not an earlier step")
      const missing = await ctx.builder.toolboxes.create(
        spec(api.url, [
          {
            name: "missing_map",
            description: "Omits a required argument.",
            steps: [{ id: "booking", operation: "get_booking" }],
          },
        ]),
        admin,
      )
      expect(JSON.stringify(missing)).toContain("Required argument 'booking_id'")
    } finally {
      api.server.stop(true)
    }
  })

  test("computes composite semver bumps and round-trips a manifest", async () => {
    const api = serve()
    await using ctx = await setup()
    try {
      const created = await ctx.builder.toolboxes.create(spec(api.url, [lookup]), admin)
      if (!("detail" in created)) throw new Error(JSON.stringify(created))
      const before = ctx.builder.toolboxes.validate(created.detail.id)!
      const updated = await ctx.builder.toolboxes.update(
        created.detail.id,
        spec(api.url, [{ ...lookup, timeoutMs: 10_000 }]),
        admin,
      )
      if (!updated || !("detail" in updated)) throw new Error(JSON.stringify(updated))
      const after = ctx.builder.toolboxes.validate(created.detail.id)!
      const diff = ToolboxSemver.diff(
        { spec: created.detail.spec, tools: before.tools },
        { spec: updated.detail.spec, tools: after.tools },
      )
      expect(diff.bump).toBe("major")
      expect(diff.tools.find((tool) => tool.toolName === "travel_lookup_trip")?.reasons).toContain("Timeout lowered")
      const manifest = ToolboxManifest.toManifest(updated.detail.spec)
      expect(manifest.composites[0]?.name).toBe("lookup_trip")
      const converted = ToolboxManifest.toSpec(manifest)
      if ("errors" in converted) throw new Error(JSON.stringify(converted.errors))
      expect(converted.spec.composites[0]?.name).toBe("lookup_trip")
    } finally {
      api.server.stop(true)
    }
  })
})
