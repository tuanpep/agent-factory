export * as Cli from "./cli"

import path from "node:path"

import { Client } from "@xone/contracts/client"
import type { Toolbox } from "@xone/contracts/toolbox"
import type { ToolboxReview } from "@xone/contracts/toolbox-review"

import { Connection } from "./connection"
import { Diff } from "./diff"
import { Errors } from "./errors"
import { Manifest } from "./manifest"
import { TestCase } from "./test-case"
import { Transport } from "./transport"
import { Validate } from "./validate"

export interface Io {
  cwd: string
  env: Record<string, string | undefined>
  stdout: (text: string) => void
  stderr: (text: string) => void
}

export const USAGE = `xone toolbox <command> [options]

Commands:
  validate [manifest] [--server] [--id <toolbox-id>] [--json]
  diff <manifest> [--id <toolbox-id>] [--json]
  push <manifest> [--id <toolbox-id>] [--expected-draft-version <n>] [--submit] [--note <text>] [--json]
  pull <toolbox> [--id <toolbox-id>] [--version <n>] [--format yaml|json] [--out <file>]
  test <manifest> [--id <toolbox-id>] [--json]

Options:
  --url <url>   Server origin (default: XONE_SERVER_URL, or http://localhost:XONE_PORT, or :3001)

Environment:
  XONE_TOKEN                         Bearer token for API calls
  XONE_EMAIL, XONE_PASSWORD          Obtain a bearer token from /api/auth/token when XONE_TOKEN is unset
  XONE_SERVER_URL                    Server origin
`

export function defaultIo(): Io {
  return {
    cwd: process.cwd(),
    env: process.env,
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  }
}

export async function run(argv: string[], io: Io = defaultIo()): Promise<number> {
  try {
    const { url, args } = extractUrl(argv)
    if (!args.length || args[0] === "help" || args.includes("--help") || args.includes("-h")) {
      io.stdout(USAGE)
      return 0
    }
    if (args[0] !== "toolbox" || !args[1]) throw new Errors.Usage("Expected 'xone toolbox <command>'")
    const command = args[1]
    const rest = args.slice(2)
    if (command === "validate") return await validateCommand(rest, io, url)
    if (command === "diff") return await diffCommand(rest, io, url)
    if (command === "push") return await pushCommand(rest, io, url)
    if (command === "pull") return await pullCommand(rest, io, url)
    if (command === "test") return await testCommand(rest, io, url)
    throw new Errors.Usage(`Unknown toolbox command '${command}'`)
  } catch (cause) {
    io.stderr(`Error: ${Errors.message(cause)}\n`)
    if (cause instanceof Client.Error && cause.fields?.length)
      io.stderr(`${cause.fields.map((field) => `${field.path.join(".") || "value"}: ${field.message}`).join("\n")}\n`)
    return cause instanceof Errors.Usage ? 2 : 1
  }
}

interface OptionSpec {
  flags: readonly string[]
  values: readonly string[]
}

interface Options {
  positionals: string[]
  flags: Set<string>
  values: Record<string, string>
}

async function validateCommand(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, { flags: ["server", "json"], values: ["id"] })
  if (options.positionals.length > 1) throw new Errors.Usage("validate takes at most one manifest file")
  const file = options.positionals[0]
  const server = options.flags.has("server")
  const json = options.flags.has("json")
  if (!file && !server) throw new Errors.Usage("Pass a manifest file, or --server with --id")
  const output: {
    local?: { ok: boolean; errors: Toolbox.FieldError[] }
    server?: { id: string; ok: boolean; errors: Toolbox.FieldError[]; tools: Toolbox.Snapshot[] }
  } = {}
  let loaded: Manifest.Loaded | undefined
  if (file) {
    loaded = await Manifest.load(file, io.cwd)
    const errors = Validate.local(loaded)
    output.local = { ok: errors.length === 0, errors }
  }
  if (server && (output.local?.ok ?? true)) {
    const connection = await Connection.connect({ env: io.env, url })
    const name = options.values.id ? undefined : loaded ? Manifest.name(loaded.value) : undefined
    const id = await requireToolboxId(connection, { id: options.values.id, name })
    const validation = await connection.client.toolbox.validate(id)
    output.server = { id, ok: validation.ok, errors: validation.errors, tools: validation.tools }
  }
  const ok = (output.local?.ok ?? true) && (output.server?.ok ?? true)
  if (json) io.stdout(`${JSON.stringify(output, null, 2)}\n`)
  else {
    if (output.local) {
      if (output.local.ok) io.stdout(`Manifest is valid${file ? `: ${file}` : ""}\n`)
      else io.stderr(`${Validate.format(output.local.errors)}\n`)
    }
    if (output.server) {
      if (output.server.ok)
        io.stdout(`Server draft ${output.server.id} is valid (${output.server.tools.length} tools)\n`)
      else io.stderr(`Server draft ${output.server.id} is invalid:\n${Validate.format(output.server.errors)}\n`)
    }
  }
  return ok ? 0 : 1
}

async function diffCommand(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, { flags: ["json"], values: ["id"] })
  if (options.positionals.length !== 1) throw new Errors.Usage("diff takes one manifest file")
  const json = options.flags.has("json")
  const loaded = await Manifest.load(options.positionals[0]!, io.cwd)
  const errors = Validate.local(loaded)
  if (errors.length) {
    writeErrors(io, errors, json)
    return 1
  }
  const canonical = Validate.canonical(loaded)
  if ("errors" in canonical) {
    writeErrors(io, canonical.errors, json)
    return 1
  }
  const connection = await Connection.connect({ env: io.env, url })
  const id = await requireToolboxId(connection, { id: options.values.id, name: Manifest.name(loaded.value) })
  const detail = await connection.client.toolbox.get(id)
  if (detail.publishedVersion === null)
    throw new Errors.Cli(`Toolbox '${detail.spec.name}' has no published version to compare.`)
  const published = await Transport.exportManifest(connection, id, { version: String(detail.publishedVersion) })
  const differences = Diff.compare(published, canonical.manifest)
  if (json)
    io.stdout(`${JSON.stringify({ toolboxID: id, publishedVersion: detail.publishedVersion, differences }, null, 2)}\n`)
  else if (differences.length) io.stdout(`${differences.map(Diff.format).join("\n")}\n`)
  else io.stdout(`No differences with published version ${detail.publishedVersion}.\n`)
  return differences.length ? 1 : 0
}

async function pushCommand(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, {
    flags: ["submit", "json"],
    values: ["id", "expected-draft-version", "note"],
  })
  if (options.positionals.length !== 1) throw new Errors.Usage("push takes one manifest file")
  const json = options.flags.has("json")
  if (options.values.note !== undefined && !options.flags.has("submit"))
    throw new Errors.Usage("--note is only used with --submit")
  const expected = positive(options.values["expected-draft-version"], "--expected-draft-version")
  const loaded = await Manifest.load(options.positionals[0]!, io.cwd)
  const errors = Validate.local(loaded)
  if (errors.length) {
    writeErrors(io, errors, json)
    return 1
  }
  const canonical = Validate.canonical(loaded)
  if ("errors" in canonical) {
    writeErrors(io, canonical.errors, json)
    return 1
  }
  const connection = await Connection.connect({ env: io.env, url })
  const manifestName = Manifest.name(loaded.value) ?? "toolbox"
  const target = options.values.id ?? (await findByName(connection, manifestName))?.id
  const imported = await Transport.importManifest(connection, {
    manifest: canonical.manifest,
    ...(target === undefined ? {} : { toolboxID: target }),
    ...(expected === undefined ? {} : { expectedDraftVersion: expected }),
  })
  let submitted: ToolboxReview.Record | undefined
  if (options.flags.has("submit"))
    submitted = await connection.client.toolbox.submit(imported.detail.id, {
      expectedDraftVersion: imported.detail.draftVersion,
      ...(options.values.note === undefined ? {} : { note: options.values.note }),
    })
  if (json)
    io.stdout(
      `${JSON.stringify({ created: imported.created, detail: imported.detail, submitted: submitted ?? null }, null, 2)}\n`,
    )
  else {
    io.stdout(
      `${imported.created ? "Created" : "Updated"} toolbox '${imported.detail.spec.name}' (${imported.detail.id}) at draft version ${imported.detail.draftVersion}.\n`,
    )
    if (submitted) io.stdout(`Submitted for review: ${submitted.id}\n`)
  }
  return 0
}

async function pullCommand(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, { flags: [], values: ["id", "version", "format", "out"] })
  if (options.positionals.length > 1) throw new Errors.Usage("pull takes one toolbox ID or name")
  const file = options.positionals[0]
  if (file && options.values.id) throw new Errors.Usage("Pass the toolbox once, either positionally or with --id")
  const reference = options.values.id ?? file
  if (!reference) throw new Errors.Usage("pull needs a toolbox ID or name")
  const out = options.values.out
  const rawFormat = options.values.format ?? (out?.toLowerCase().endsWith(".json") ? "json" : "yaml")
  const format = rawFormat.toLowerCase()
  if (format !== "yaml" && format !== "json" && format !== "yml")
    throw new Errors.Usage("--format must be yaml or json")
  const connection = await Connection.connect({ env: io.env, url })
  const id = options.values.id
    ? options.values.id
    : reference.startsWith("tbx_")
      ? reference
      : await requireToolboxId(connection, { name: reference })
  const manifest = await Transport.exportManifest(
    connection,
    id,
    options.values.version === undefined ? {} : { version: options.values.version },
  )
  const text = format === "json" ? JSON.stringify(manifest, null, 2) : Bun.YAML.stringify(manifest, null, 2)
  const content = text.endsWith("\n") ? text : `${text}\n`
  if (out && out !== "-") {
    await Bun.write(path.resolve(io.cwd, out), content)
    return 0
  }
  io.stdout(content)
  return 0
}

async function testCommand(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, { flags: ["json"], values: ["id"] })
  if (options.positionals.length !== 1) throw new Errors.Usage("test takes one manifest file")
  const json = options.flags.has("json")
  const loaded = await Manifest.load(options.positionals[0]!, io.cwd)
  const parsed = Manifest.info(loaded.value)
  if ("errors" in parsed) {
    writeErrors(io, parsed.errors, json)
    return 1
  }
  if (!parsed.manifest.tests.length) {
    if (json) io.stdout(`${JSON.stringify({ toolboxID: options.values.id ?? null, results: [] }, null, 2)}\n`)
    else io.stdout("No saved test cases.\n")
    return 0
  }
  const connection = await Connection.connect({ env: io.env, url })
  const id = await requireToolboxId(connection, { id: options.values.id, name: parsed.manifest.name })
  const results: {
    operation: string
    passed: boolean
    skipped: boolean
    message: string
    result: Toolbox.TestResult
  }[] = []
  for (const test of parsed.manifest.tests) {
    const result = await connection.client.toolbox.test(id, {
      operation: test.operation,
      arguments: test.arguments,
    })
    const outcome = TestCase.evaluate(test, result)
    results.push({ operation: test.operation, ...outcome, result })
  }
  const skipped = results.filter((entry) => entry.skipped).length
  const passed = results.filter((entry) => entry.passed && !entry.skipped).length
  const failed = results.length - passed - skipped
  if (json) io.stdout(`${JSON.stringify({ toolboxID: id, passed: failed === 0, results }, null, 2)}\n`)
  else {
    for (const entry of results)
      io.stdout(`${entry.skipped ? "SKIP" : entry.passed ? "PASS" : "FAIL"} ${entry.operation}: ${entry.message}\n`)
    io.stdout(`${passed} passed, ${failed} failed, ${skipped} skipped.\n`)
  }
  return failed ? 1 : 0
}

async function findByName(connection: Connection.Options, name: string) {
  const matches = (await connection.client.toolbox.list()).filter(
    (toolbox) => toolbox.name.toLowerCase() === name.toLowerCase(),
  )
  if (matches.length > 1) throw new Errors.Cli(`Multiple toolboxes are named '${name}'; pass --id.`)
  return matches[0]
}

async function requireToolboxId(connection: Connection.Options, target: { id?: string; name?: string }) {
  if (target.id) return target.id
  if (!target.name) throw new Errors.Usage("Pass --id <toolbox-id>, or use a manifest with a name.")
  const found = await findByName(connection, target.name)
  if (!found) throw new Errors.Cli(`No toolbox named '${target.name}' on the server.`)
  return found.id
}

function writeErrors(io: Io, errors: Toolbox.FieldError[], json: boolean) {
  if (json) io.stdout(`${JSON.stringify({ errors }, null, 2)}\n`)
  else io.stderr(`${Validate.format(errors)}\n`)
}

function positive(value: string | undefined, option: string) {
  if (value === undefined) return undefined
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) throw new Errors.Usage(`${option} must be a positive integer`)
  return number
}

function extractUrl(argv: string[]) {
  const args: string[] = []
  let url: string | undefined
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]!
    if (arg === "--url") {
      const value = argv[++index]
      if (value === undefined) throw new Errors.Usage("--url needs a value")
      url = value
    } else if (arg.startsWith("--url=")) url = arg.slice("--url=".length)
    else args.push(arg)
  }
  return { url, args }
}

function parseOptions(args: string[], spec: OptionSpec): Options {
  const positionals: string[] = []
  const flags = new Set<string>()
  const values: Record<string, string> = {}
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!
    if (arg === "--") {
      positionals.push(...args.slice(index + 1))
      break
    }
    if (!arg.startsWith("--")) {
      positionals.push(arg)
      continue
    }
    const equals = arg.indexOf("=")
    const name = equals < 0 ? arg.slice(2) : arg.slice(2, equals)
    if (spec.flags.includes(name)) {
      if (equals >= 0) throw new Errors.Usage(`--${name} takes no value`)
      flags.add(name)
      continue
    }
    if (spec.values.includes(name)) {
      const inline = equals < 0 ? undefined : arg.slice(equals + 1)
      if (inline !== undefined) {
        values[name] = inline
        continue
      }
      const value = args[++index]
      if (value === undefined) throw new Errors.Usage(`--${name} needs a value`)
      values[name] = value
      continue
    }
    throw new Errors.Usage(`Unknown option --${name}`)
  }
  return { positionals, flags, values }
}
