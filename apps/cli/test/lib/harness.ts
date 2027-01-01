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
import { Cli } from "../../src/cli"

/** Start the real server on port 0 with memory stores and a seeded admin account. `replies` script the platform model. */
export async function startFactory(replies: Parameters<typeof ScriptedModel.create>[0] = []) {
  const project = await tmpProject()
  const identity = IdentityStore.memory()
  const files = FileStore.memory()
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files, writes: true })
  const application = await Server.compose(project.config, {
    newInstallMode: "observe",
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

interface CliTarget {
  url: string
  token: string
  email: string
  password: string
}

interface CliOptions {
  credentials?: boolean
  env?: Record<string, string>
}

/**
 * Run one real CLI command in this process, with its own directory, environment and output. Starting a process per
 * command costs far more than the command, so only `spawnCli` does that.
 */
export async function runCli(
  target: CliTarget,
  directory: string,
  args: string[],
  options: CliOptions = {},
): Promise<CliResult> {
  const stdout: string[] = []
  const stderr: string[] = []
  const exitCode = await Cli.run(args, {
    cwd: directory,
    env: cliEnv(target, options),
    stdout: (text) => stdout.push(text),
    stderr: (text) => stderr.push(text),
  })
  return { stdout: stdout.join(""), stderr: stderr.join(""), exitCode }
}

/** Run the CLI entrypoint in a subprocess, to cover arguments, environment, directory, output and exit code. */
export async function spawnCli(
  target: CliTarget,
  directory: string,
  args: string[],
  options: CliOptions = {},
): Promise<CliResult> {
  const proc = Bun.spawn([process.execPath, path.resolve(import.meta.dir, "../../src/main.ts"), ...args], {
    cwd: directory,
    env: cliEnv(target, options),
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

function cliEnv(target: CliTarget, options: CliOptions) {
  return {
    ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("XONE_"))),
    XONE_SERVER_URL: target.url,
    ...(options.credentials
      ? { XONE_EMAIL: target.email, XONE_PASSWORD: target.password }
      : { XONE_TOKEN: target.token }),
    ...options.env,
  }
}
