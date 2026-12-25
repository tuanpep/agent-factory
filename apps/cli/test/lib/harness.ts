import path from "node:path"

import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import { AgentStore } from "@xone/builder/agent-store"
import { Artifacts } from "@xone/builder/artifacts"
import { ArtifactStore } from "@xone/builder/artifact-store"
import { FileStore } from "@xone/builder/file-store"
import { IdentityStore } from "@xone/builder/identity-store"
import { RegistryStore } from "@xone/builder/registry-store"
import { SecretStore } from "@xone/builder/secret-store"
import { ToolboxStore } from "@xone/builder/toolbox-store"

import { Server } from "../../../server/src/server"
import { ADMIN, adminSession } from "../../../server/test/lib/client"
import { tmpProject } from "../../../../packages/agent/test/lib/project"

/** Start the real server on port 0 with memory stores and a seeded admin account. `replies` script the platform model. */
export async function startFactory(replies: Parameters<typeof ScriptedModel.create>[0] = []) {
  const project = await tmpProject()
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const application = await Server.compose(project.config, {
    agents: AgentStore.memory(),
    registry: RegistryStore.memory(),
    secretStore: SecretStore.memory(),
    identity,
    toolboxes: ToolboxStore.memory(),
    files,
    artifacts,
    env: {},
    runs: Store.memory(),
    model: ScriptedModel.create(replies).model,
  })
  const app = application.builder
  await app.settings.update({
    ...app.settings.get(),
    permission: { "*": "allow" },
    egress: { approvedInternalHosts: ["127.0.0.1"] },
  })
  const server = Server.listen(application, { port: 0 })
  const admin = await adminSession(server.url.origin, identity)
  return {
    url: server.url.origin,
    token: admin.token,
    email: ADMIN.email,
    password: ADMIN.password,
    client: admin.client,
    identity,
    directory: project.directory,
    async [Symbol.asyncDispose]() {
      await server.stop(true)
      await app.close()
      await project[Symbol.asyncDispose]()
    },
  }
}

/** A small upstream HTTP API for running toolbox tests without leaving the machine. */
export function startUpstream() {
  const seen: { method: string; path: string }[] = []
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(request) {
      const url = new URL(request.url)
      seen.push({ method: request.method, path: url.pathname })
      if (url.pathname === "/orders/missing") return new Response("not found", { status: 404 })
      if (url.pathname.startsWith("/orders/") && request.method === "GET")
        return Response.json({ id: decodeURIComponent(url.pathname.slice("/orders/".length)), status: "paid" })
      if (url.pathname === "/orders" && request.method === "POST") return Response.json({ id: "new" }, { status: 201 })
      return new Response("ok")
    },
  })
  return {
    url: `http://127.0.0.1:${server.port}`,
    seen,
    async [Symbol.asyncDispose]() {
      await server.stop(true)
    },
  }
}

export function ordersManifest(baseUrl: string, overrides: object = {}) {
  return {
    apiVersion: "xone.dev/toolbox/v1",
    name: "orders",
    prefix: "orders",
    title: "Orders API",
    description: "Read orders.",
    category: "travel",
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl,
        credentials: [],
        allowHosts: ["127.0.0.1"],
        operations: [
          {
            name: "get_order",
            description: "Look up one order.",
            method: "GET",
            path: "/orders/{id}",
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: { id: { type: "string" } },
            },
            response: { select: ["id", "status"] },
            risk: "read",
          },
          {
            name: "create_order",
            description: "Create one order.",
            method: "POST",
            path: "/orders",
            parameters: {
              type: "object",
              additionalProperties: false,
              properties: { title: { type: "string" } },
            },
            response: { select: ["id"] },
            risk: "write",
          },
        ],
      },
    ],
    ...overrides,
  }
}

export async function writeYaml(file: string, value: unknown) {
  await Bun.write(file, `${Bun.YAML.stringify(value, null, 2)}\n`)
}

interface CliResult {
  stdout: string
  stderr: string
  exitCode: number
}

/** Run the real CLI entrypoint in a subprocess, with runtime environment credentials. */
export async function runCli(
  factory: { url: string; token: string; email: string; password: string },
  directory: string,
  args: string[],
  options: { credentials?: boolean; env?: Record<string, string> } = {},
): Promise<CliResult> {
  const base: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env))
    if (value !== undefined && !key.startsWith("XONE_")) base[key] = value
  const auth = options.credentials
    ? { XONE_EMAIL: factory.email, XONE_PASSWORD: factory.password }
    : { XONE_TOKEN: factory.token }
  const proc = Bun.spawn([process.execPath, path.resolve(import.meta.dir, "../../src/main.ts"), ...args], {
    cwd: directory,
    env: { ...base, XONE_SERVER_URL: factory.url, ...auth, ...options.env },
    stdout: "pipe",
    stderr: "pipe",
  })
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { stdout, stderr, exitCode }
}
