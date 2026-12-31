export * as Cli from "./cli"

import path from "node:path"

import { Client } from "@xone/contracts/client"
import { Id } from "@xone/contracts/id"
import type { AgentTest } from "@xone/contracts/agent-test"
import type { Registry } from "@xone/contracts/registry"
import type { Toolbox } from "@xone/contracts/toolbox"
import type { ToolboxReview } from "@xone/contracts/toolbox-review"

import { Connection } from "./connection"
import { Diff } from "./diff"
import { Errors } from "./errors"
import { Formats } from "./formats"
import { Manifest } from "./manifest"
import { Plugin } from "./plugin"
import { TestCase } from "./test-case"
import { TestReport } from "./test-report"
import { Transport } from "./transport"
import { Validate } from "./validate"

export interface Io {
  cwd: string
  env: Record<string, string | undefined>
  stdout: (text: string) => void
  stderr: (text: string) => void
}

export const USAGE = `xone <command> [options]

Toolbox commands:
  xone toolbox validate [manifest] [--server] [--id <toolbox-id>] [--json]
  xone toolbox diff <manifest> [--id <toolbox-id>] [--json]
  xone toolbox push <manifest> [--id <toolbox-id>] [--expected-draft-version <n>] [--submit] [--note <text>] [--json]
  xone toolbox pull <toolbox> [--id <toolbox-id>] [--version <n>] [--format yaml|json] [--out <file>]
  xone toolbox test <manifest> [--id <toolbox-id>] [--json]

Manifest commands for skill, prompt, policy and agent:
  xone <kind> validate <manifest> [--json]
  xone <kind> diff <manifest> [--id <item-id>] [--version <n>] [--lock] [--json]
  xone <kind> push <manifest> [--id <item-id>] [--expected-draft-revision <n>] [--locked] [--json]
                       agent push also takes [--owner <user-id>] [--backup <user-id>] [--purpose <text>]
  xone <kind> pull <name-or-id> [--id <item-id>] [--version <n>] [--format yaml|json|md|zip]
                       [--out <file-or-folder>] [--lock]
  xone <kind> promote <name-or-id> [--id <item-id>] [--changelog <text>] [--json]
  xone promote <kind> <name-or-id> [--id <item-id>] [--changelog <text>] [--json]

Agent Plugin folders (drafts only, nothing is published):
  xone plugin preview <folder> [--json]
  xone plugin apply <folder> [<item-key>...] [--json]
  xone plugin export <item>... --name <plugin-name> --out <new-or-empty-folder> [--version <v>]
                     [--description <text>] [--json]
      <item> is an ID, skill:<name> or mcp:<toolbox-name>, each optionally @<version>

Agent tests:
  xone agent test <name-or-id> [--id <agent-id>] [--version <n>|--draft] [--model scripted|agent]
                  [--gate] [--label <label>] [--json]

Options:
  --url <url>   Server origin (default: XONE_SERVER_URL, or http://localhost:XONE_PORT, or :3001)

Environment:
  XONE_TOKEN                         Bearer token for API calls
  XONE_EMAIL, XONE_PASSWORD          Obtain a bearer token by signing in when XONE_TOKEN is unset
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
    const first = args[0]!
    if (first === "toolbox") {
      if (!args[1]) throw new Errors.Usage("Expected 'xone toolbox <command>'")
      const command = args[1]
      const rest = args.slice(2)
      if (command === "validate") return await validateCommand(rest, io, url)
      if (command === "diff") return await diffCommand(rest, io, url)
      if (command === "push") return await pushCommand(rest, io, url)
      if (command === "pull") return await pullCommand(rest, io, url)
      if (command === "test") return await testCommand(rest, io, url)
      throw new Errors.Usage(`Unknown toolbox command '${command}'`)
    }
    const kind = Formats.KINDS.find((entry) => entry === first)
    if (kind) return await kindCommand(kind, args.slice(1), io, url)
    if (first === "plugin") return await pluginCommand(args.slice(1), io, url)
    if (first === "promote") return await promoteCommand(args.slice(1), io, url)
    throw new Errors.Usage(`Unknown command '${first}'`)
  } catch (cause) {
    io.stderr(`Error: ${Plugin.printable(Errors.message(cause))}\n`)
    if (cause instanceof Client.Error && cause.fields?.length)
      io.stderr(
        `${cause.fields.map((field) => Plugin.printable(`${field.path.join(".") || "value"}: ${field.message}`)).join("\n")}\n`,
      )
    return cause instanceof Errors.Usage ? 2 : 1
  }
}

/** `preview` saves nothing; `apply` writes drafts, only the named items when any are. */
async function pluginCommand(args: string[], io: Io, url?: string) {
  const command = args[0]
  if (command === "export") return await exportPlugin(args.slice(1), io, url)
  if (command !== "preview" && command !== "apply")
    throw new Errors.Usage("Expected 'xone plugin preview|apply|export'")
  const options = parseOptions(args.slice(1), { flags: ["json"], values: [] })
  const [folder, ...keys] = options.positionals
  if (!folder || (command === "preview" && keys.length))
    throw new Errors.Usage(`plugin ${command} takes one plugin folder${command === "apply" ? " and item keys" : ""}`)
  const upload = await Plugin.read(folder, io.cwd)
  const connection = await Connection.connect({ env: io.env, url })
  const preview = await connection.client.plugin.preview(upload)
  const unknown = keys.filter((key) => !preview.items.some((item) => item.key === key))
  if (unknown.length) throw new Errors.Cli(`The plugin has no item ${unknown.join(", ")}; nothing was written`)
  const result =
    command === "preview"
      ? preview
      : await connection.client.plugin
          .apply({ ...upload, ...(keys.length ? { items: keys } : {}) })
          .catch((cause: unknown) => {
            // The preview just accepted this token, so a 401 here is the step-up that writing a skill needs.
            if (!(cause instanceof Client.Error) || cause.status !== 401) throw cause
            throw new Errors.Cli(
              "Nothing was written: writing skills needs a sign-in within the last 10 minutes. " +
                "Unset XONE_TOKEN and set XONE_EMAIL and XONE_PASSWORD, or use a token created just now. " +
                "To write only MCP servers, name their item keys.",
            )
          })
  const written = result.items.filter((item) => item.applied).length
  if (options.flags.has("json")) io.stdout(`${JSON.stringify(result, null, 2)}\n`)
  else {
    io.stdout(Plugin.format(result))
    if (command === "apply") io.stdout(`Wrote ${written} drafts. Nothing was published.\n`)
  }
  if (command === "preview") return 0
  // A named item that was skipped was asked for and not written, the same as a conflict.
  const failed = result.items.some((item) =>
    keys.length
      ? keys.includes(item.key) && (item.action === "conflict" || item.action === "skipped")
      : item.action === "conflict",
  )
  return failed ? 1 : 0
}

/** Writes published skills and MCP servers as a plugin folder. Exits 1 when a listed item is not in it at all. */
async function exportPlugin(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, { flags: ["json"], values: ["name", "out", "version", "description"] })
  const { name, out, version, description } = options.values
  if (!options.positionals.length || !name || !out)
    throw new Errors.Usage("plugin export takes items, --name <plugin-name> and --out <folder>")
  const refs = options.positionals.map((ref) => {
    const [, reference, at] = /^([^@]+)(?:@([1-9]\d*))?$/.exec(ref) ?? []
    if (!reference) throw new Errors.Usage(`'${ref}' is not <item> or <item>@<version>`)
    return { reference, version: at === undefined ? undefined : Number(at) }
  })
  const connection = await Connection.connect({ env: io.env, url })
  const items: { id: string; version?: number }[] = []
  for (const ref of refs) items.push({ id: await exportItemId(connection, ref.reference), version: ref.version })
  const exported = await connection.client.plugin.export({ name, version, description, items })
  const absent = items.some((item) => !exported.included.some((entry) => entry.id === item.id))
  const written = exported.included.length > 0
  if (written) await Plugin.write(exported.files, out, io.cwd)
  if (options.flags.has("json")) {
    const { plugin, included, omitted } = exported
    io.stdout(`${JSON.stringify({ plugin, out: written ? out : null, included, omitted }, null, 2)}\n`)
  } else {
    io.stdout(Plugin.formatExport(exported))
    io.stdout(
      written
        ? `Wrote ${exported.files.length} files to ${Plugin.printable(out)}.\n`
        : "Nothing to export; nothing was written.\n",
    )
  }
  return absent ? 1 : 0
}

/** `skill:<name>` and `mcp:<toolbox-name>` are looked up; anything else is an ID for the server to judge. */
async function exportItemId(connection: Connection.Options, reference: string) {
  const [, kind, name] = /^(skill|mcp):(.+)$/.exec(reference) ?? []
  if (kind === "skill") return (await resolveTarget(connection, "skill", { name })).id
  if (kind === "mcp") return requireToolboxId(connection, { name })
  return reference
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

async function kindCommand(kind: Formats.Kind, args: string[], io: Io, url?: string) {
  const command = args[0]
  if (!command) throw new Errors.Usage(`Expected 'xone ${kind} <command>'`)
  const rest = args.slice(1)
  if (command === "test" && kind === "agent") return await testAgent(rest, io, url)
  if (command === "validate") return await validateKind(kind, rest, io)
  if (command === "diff") return await diffKind(kind, rest, io, url)
  if (command === "push") return await pushKind(kind, rest, io, url)
  if (command === "pull") return await pullKind(kind, rest, io, url)
  if (command === "promote") return await promoteKind(kind, rest, io, url)
  throw new Errors.Usage(`Unknown ${kind} command '${command}'`)
}

/** Runs every saved test case of one agent version. With `--gate`, the server's release comparison runs them. */
async function testAgent(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, {
    flags: ["draft", "gate", "json"],
    values: ["id", "version", "model", "label"],
  })
  if (options.positionals.length > 1) throw new Errors.Usage("agent test takes one agent name or ID")
  const reference = options.positionals[0]
  if (reference && options.values.id) throw new Errors.Usage("Pass the agent once, either positionally or with --id")
  if (!reference && !options.values.id) throw new Errors.Usage("agent test needs an agent ID or name")
  const version = positive(options.values.version, "--version")
  const draft = options.flags.has("draft")
  const gated = options.flags.has("gate")
  const model = options.values.model ?? "scripted"
  if (model !== "scripted" && model !== "agent") throw new Errors.Usage("--model must be scripted or agent")
  if (draft && version !== undefined) throw new Errors.Usage("Pass --version or --draft, not both")
  if (draft && gated) throw new Errors.Usage("--gate compares published versions; it cannot be used with --draft")
  if (options.values.label !== undefined && !gated) throw new Errors.Usage("--label is only used with --gate")
  const connection = await Connection.connect({ env: io.env, url })
  const { id } = await resolveTarget(connection, "agent", { id: options.values.id, name: reference })
  const target: AgentTest.Candidate["agent"] = draft
    ? { draft: true }
    : { version: version ?? (await newestAgentVersion(connection, id)) }
  const { entries, gate } =
    gated && "version" in target
      ? await compareAgent(connection, id, { version: target.version, label: options.values.label, model })
      : { entries: await runAgentCases(connection, id, target, model), gate: null }
  const passed = entries.every((entry) => entry.status === "passed") && !gate?.blockers.length
  if (options.flags.has("json"))
    io.stdout(
      `${JSON.stringify(
        { agentID: id, target, model, passed, summary: TestReport.counts(entries), gate, cases: entries },
        null,
        2,
      )}\n`,
    )
  else io.stdout(TestReport.format(entries, gate))
  return passed ? 0 : 1
}

async function newestAgentVersion(connection: Connection.Options, id: string) {
  const latest = (await connection.client.agent.versions(id)).at(-1)
  if (!latest) throw new Errors.Cli("The agent has no published version; pass --draft to test its draft.")
  return latest.version
}

async function runAgentCases(
  connection: Connection.Options,
  id: string,
  agent: AgentTest.Candidate["agent"],
  model: AgentTest.Model,
) {
  const cases = await connection.client.agentTest.list(id)
  if (!cases.length) throw new Errors.Cli("The agent has no saved test cases.")
  const entries: TestReport.Entry[] = []
  // One at a time: the server queues the test runs of an agent.
  for (const testCase of cases) {
    const run = await connection.client.agentTest.run(id, { caseID: testCase.id, candidate: { agent }, model })
    entries.push(TestReport.entry(testCase.id, testCase.name, run))
  }
  return entries
}

async function compareAgent(
  connection: Connection.Options,
  id: string,
  input: { version: number; label?: string; model: AgentTest.Model },
) {
  if (!(await connection.client.agent.releasePolicy(id)).policy)
    throw new Errors.Cli("The agent has no release policy, so there is no gate to check.")
  const report = await connection.client.agent.compareReleases(id, input)
  if (!report.cases.length) throw new Errors.Cli("The agent has no saved test cases.")
  const entries: TestReport.Entry[] = []
  for (const compared of report.cases) {
    const run = compared.candidate && (await connection.client.agentTest.getRun(id, compared.candidate.runID))
    entries.push(TestReport.entry(compared.caseID, compared.name || compared.caseID, run))
  }
  const gate: TestReport.Gate = {
    label: report.label,
    reportID: report.id,
    baseline: report.baseline,
    summary: report.summary,
    blockers: report.blockers,
  }
  return { entries, gate }
}

async function validateKind(kind: Formats.Kind, args: string[], io: Io) {
  const options = parseOptions(args, { flags: ["json"], values: [] })
  if (options.positionals.length !== 1) throw new Errors.Usage(`${kind} validate takes one manifest file`)
  const file = options.positionals[0]!
  const json = options.flags.has("json")
  const result = await Formats.parseFile(kind, file, io.cwd)
  const output = { local: { ok: result.ok, errors: result.ok ? [] : result.errors } }
  if (json) io.stdout(`${JSON.stringify(output, null, 2)}\n`)
  else if (result.ok) io.stdout(`Manifest is valid: ${file}\n`)
  else io.stderr(`${Validate.format(result.errors)}\n`)
  return result.ok ? 0 : 1
}

async function diffKind(kind: Formats.Kind, args: string[], io: Io, url?: string) {
  const options = parseOptions(args, { flags: ["json", "lock"], values: ["id", "version"] })
  if (options.positionals.length !== 1) throw new Errors.Usage(`${kind} diff takes one manifest file`)
  const json = options.flags.has("json")
  const lock = options.flags.has("lock")
  const version = positive(options.values.version, "--version")
  const result = await Formats.parseFile(kind, options.positionals[0]!, io.cwd)
  if (!result.ok) {
    writeErrors(io, result.errors, json)
    return 1
  }
  const connection = await Connection.connect({ env: io.env, url })
  const target = await resolveTarget(connection, kind, {
    id: options.values.id,
    name: result.parsed.manifest.name,
  })
  const publishedVersion = version ?? (await latestVersion(connection, kind, target.id, result.parsed.manifest.name))
  const exported = await exportTarget(connection, kind, target.id, { version: publishedVersion, lock })
  const decoded = Formats.decode(kind, exported.content, exported.filename ?? `${kind} manifest`)
  if (!decoded.ok) {
    writeErrors(io, decoded.errors, json)
    return 1
  }
  const differences = Diff.compareValues(
    Formats.diffView(kind, decoded.parsed.manifest, { lock }),
    Formats.diffView(kind, result.parsed.manifest, { lock }),
  )
  if (json)
    io.stdout(
      `${JSON.stringify(
        {
          ...(kind === "agent" ? { agentID: target.id } : { itemID: target.id, kind }),
          publishedVersion,
          differences,
        },
        null,
        2,
      )}\n`,
    )
  else if (differences.length) io.stdout(`${differences.map(Diff.format).join("\n")}\n`)
  else io.stdout(`No differences with published version ${publishedVersion}.\n`)
  return differences.length ? 1 : 0
}

async function pushKind(kind: Formats.Kind, args: string[], io: Io, url?: string) {
  const options = parseOptions(args, {
    flags: ["json", "locked", "lock"],
    values: ["id", "expected-draft-revision", "expected-draft-version", "owner", "backup", "purpose"],
  })
  if (options.positionals.length !== 1) throw new Errors.Usage(`${kind} push takes one manifest file`)
  const json = options.flags.has("json")
  const locked = options.flags.has("locked") || options.flags.has("lock")
  if (locked && kind !== "agent") throw new Errors.Usage("--locked is only used with agent push")
  if (kind !== "agent" && (options.values.owner || options.values.backup || options.values.purpose))
    throw new Errors.Usage("--owner, --backup and --purpose are only used with agent push")
  const expected = positive(
    options.values["expected-draft-revision"] ?? options.values["expected-draft-version"],
    "--expected-draft-revision",
  )
  const result = await Formats.parseFile(kind, options.positionals[0]!, io.cwd)
  if (!result.ok) {
    writeErrors(io, result.errors, json)
    return 1
  }
  const connection = await Connection.connect({ env: io.env, url })
  const id = options.values.id
  const parsed = result.parsed
  if (parsed.kind === "agent") {
    const imported = await connection.client.agent.import({
      manifest: parsed.manifest,
      ...(id === undefined ? {} : { agentID: id }),
      ...(expected === undefined ? {} : { expectedDraftRevision: expected }),
      ...(locked ? { locked: true } : {}),
      ...(options.values.owner ? { ownerID: options.values.owner } : {}),
      ...(options.values.backup ? { backupOwnerID: options.values.backup } : {}),
      ...(options.values.purpose ? { purpose: options.values.purpose } : {}),
    })
    if (json)
      io.stdout(
        `${JSON.stringify(
          { kind, created: imported.created, detail: imported.spec, spec: imported.spec, item: imported.spec },
          null,
          2,
        )}\n`,
      )
    else io.stdout(`${imported.created ? "Created" : "Updated"} agent '${imported.spec.name}' (${imported.spec.id}).\n`)
    return 0
  }
  const imported = await connection.client.registry.import({
    kind: parsed.kind,
    manifest: parsed.manifest,
    ...(id === undefined ? {} : { itemID: id }),
    ...(expected === undefined ? {} : { expectedDraftRevision: expected }),
  } as Parameters<typeof connection.client.registry.import>[0])
  if (json)
    io.stdout(
      `${JSON.stringify({ kind: parsed.kind, created: imported.created, detail: imported.item, item: imported.item }, null, 2)}\n`,
    )
  else
    io.stdout(
      `${imported.created ? "Created" : "Updated"} ${parsed.kind} '${imported.item.name}' (${imported.item.id}).\n`,
    )
  return 0
}

async function pullKind(kind: Formats.Kind, args: string[], io: Io, url?: string) {
  const options = parseOptions(args, {
    flags: ["lock", "locked"],
    values: ["id", "version", "format", "out"],
  })
  if (options.positionals.length > 1) throw new Errors.Usage(`${kind} pull takes one item ID or name`)
  const positional = options.positionals[0]
  if (positional && options.values.id) throw new Errors.Usage("Pass the item once, either positionally or with --id")
  if (!positional && !options.values.id) throw new Errors.Usage(`pull needs a ${kind} ID or name`)
  const out = options.values.out
  const lock = options.flags.has("lock") || options.flags.has("locked")
  if (lock && kind !== "agent") throw new Errors.Usage("--lock is only used with agent pull")
  const version = positive(options.values.version, "--version")
  const format = options.values.format?.toLowerCase()
  if (format !== undefined && !["yaml", "yml", "json", "md", "markdown", "zip"].includes(format))
    throw new Errors.Usage("--format must be yaml, json, md or zip")
  if (format === "zip" && kind !== "skill") throw new Errors.Usage("--format zip is only used with skill pull")
  if (format === "md" || format === "markdown") {
    if (kind !== "skill" && kind !== "prompt")
      throw new Errors.Usage("--format md is only used with skill or prompt pull")
  }
  const connection = await Connection.connect({ env: io.env, url })
  const target = await resolveTarget(connection, kind, { id: options.values.id, name: positional })
  const exported = await exportTarget(connection, kind, target.id, {
    ...(version === undefined ? {} : { version }),
    lock,
  })
  const stdout = out === undefined || out === "-"
  if (format === "zip") {
    if (stdout) throw new Errors.Usage("--format zip needs --out <file>")
    await Bun.write(path.resolve(io.cwd, out!), exported.content)
    return 0
  }
  if (format === "json" || format === "yaml" || format === "yml") {
    const decoded = Formats.decode(kind, exported.content, exported.filename ?? `${kind} manifest`)
    if (!decoded.ok) {
      writeErrors(io, decoded.errors, false)
      return 1
    }
    const text =
      format === "json"
        ? `${JSON.stringify(decoded.parsed.manifest, null, 2)}\n`
        : `${Bun.YAML.stringify(decoded.parsed.manifest, null, 2).trimEnd()}\n`
    if (stdout) io.stdout(text)
    else await Bun.write(path.resolve(io.cwd, out!), text)
    return 0
  }
  if (format === "md" || format === "markdown") {
    const text =
      kind === "skill" ? Formats.unpackSkill(exported.content).markdown : new TextDecoder().decode(exported.content)
    if (stdout) io.stdout(text)
    else await Bun.write(path.resolve(io.cwd, out!), text)
    return 0
  }
  if (kind === "skill") {
    if (!stdout && out!.toLowerCase().endsWith(".zip")) {
      await Bun.write(path.resolve(io.cwd, out!), exported.content)
      return 0
    }
    if (stdout) {
      io.stdout(Formats.unpackSkill(exported.content).markdown)
      return 0
    }
    await Formats.writeSkillFolder(exported.content, out!, io.cwd)
    return 0
  }
  const text = new TextDecoder().decode(exported.content)
  if (stdout) io.stdout(text)
  else await Bun.write(path.resolve(io.cwd, out!), text)
  return 0
}

async function promoteCommand(args: string[], io: Io, url?: string) {
  const options = parseOptions(args, {
    flags: ["json"],
    values: ["id", "changelog", "message", "kind"],
  })
  const positionals = [...options.positionals]
  let kind: Formats.Kind | undefined
  const first = positionals[0]
  if (first !== undefined && isKind(first)) {
    kind = first
    positionals.shift()
  }
  if (options.values.kind !== undefined) {
    if (!isKind(options.values.kind)) throw new Errors.Usage("--kind must be skill, prompt, policy or agent")
    if (kind !== undefined && kind !== options.values.kind)
      throw new Errors.Usage(`--kind ${options.values.kind} does not match '${kind}'`)
    kind = options.values.kind
  }
  if (positionals.length > 1) throw new Errors.Usage("promote takes one kind and one item ID or name")
  if (kind === undefined && positionals[0] !== undefined) kind = kindOfId(positionals[0])
  if (kind === undefined && options.values.id !== undefined) kind = kindOfId(options.values.id)
  if (kind === undefined) throw new Errors.Usage("Pass a kind: xone promote <skill|prompt|policy|agent> <name-or-id>")
  if (positionals.length === 1 && options.values.id !== undefined)
    throw new Errors.Usage("Pass the item once, either positionally or with --id")
  if (positionals.length === 0 && options.values.id === undefined)
    throw new Errors.Usage(`promote needs a ${kind} ID or name`)
  return promoteTarget(
    kind,
    options.values.id === undefined ? { name: positionals[0] } : { id: options.values.id },
    options.values.changelog ?? options.values.message,
    options.flags.has("json"),
    io,
    url,
  )
}

async function promoteKind(kind: Formats.Kind, args: string[], io: Io, url?: string) {
  const options = parseOptions(args, { flags: ["json"], values: ["id", "changelog", "message"] })
  if (options.positionals.length > 1) throw new Errors.Usage(`${kind} promote takes one item ID or name`)
  if (options.positionals.length === 1 && options.values.id !== undefined)
    throw new Errors.Usage("Pass the item once, either positionally or with --id")
  if (options.positionals.length === 0 && options.values.id === undefined)
    throw new Errors.Usage(`promote needs a ${kind} ID or name`)
  return promoteTarget(
    kind,
    options.values.id === undefined ? { name: options.positionals[0] } : { id: options.values.id },
    options.values.changelog ?? options.values.message,
    options.flags.has("json"),
    io,
    url,
  )
}

async function promoteTarget(
  kind: Formats.Kind,
  targetInput: { id?: string; name?: string },
  changelog: string | undefined,
  json: boolean,
  io: Io,
  url?: string,
) {
  const connection = await Connection.connect({ env: io.env, url })
  const target = await resolveTarget(connection, kind, targetInput)
  if (kind === "agent") {
    const current = await connection.client.agent.get(target.id)
    const { id: _id, ...fields } = current.spec
    const saved = await connection.client.agent.update(target.id, {
      ...fields,
      revision: current.revision,
      ...(changelog === undefined ? {} : { changelog }),
    })
    const versions = await connection.client.agent.versions(saved.id)
    const latest = versions.at(-1)
    if (!latest) throw new Errors.Cli(`Agent '${saved.name}' has no published version after promotion.`)
    return writePromoted(io, json, { kind, id: saved.id, name: saved.name, version: latest.version })
  }
  const current = await connection.client.registry.get(target.id)
  if (current.kind !== kind) throw new Errors.Cli(`Item '${current.id}' is a ${current.kind}, not a ${kind}.`)
  const saved = await connection.client.registry.update(target.id, registryUpdateInput(current, changelog))
  const versions = await connection.client.registry.versions(saved.id)
  const latest = versions.at(-1)
  if (!latest) throw new Errors.Cli(`The ${kind} '${saved.name}' has no published version after promotion.`)
  return writePromoted(io, json, { kind, id: saved.id, name: saved.name, version: latest.version })
}

function registryUpdateInput(item: Registry.Item, changelog: string | undefined) {
  const common = {
    name: item.name,
    description: item.description,
    category: item.category,
    revision: item.revision,
    ...(changelog === undefined ? {} : { changelog }),
  }
  if (item.kind === "skill") return { kind: "skill" as const, ...common, spec: { body: item.spec.body } }
  if (item.kind === "prompt") return { kind: "prompt" as const, ...common, spec: { body: item.spec.body } }
  if (item.kind === "policy")
    return {
      kind: "policy" as const,
      ...common,
      spec: { rules: item.spec.rules, noRemember: item.spec.noRemember },
    }
  throw new Errors.Cli("Only skill, prompt and policy items can be promoted")
}

function writePromoted(
  io: Io,
  json: boolean,
  output: { kind: Formats.Kind; id: string; name: string; version: number },
) {
  if (json) io.stdout(`${JSON.stringify(output, null, 2)}\n`)
  else io.stdout(`Promoted ${output.kind} '${output.name}' (${output.id}) to version ${output.version}.\n`)
  return 0
}

async function exportTarget(
  connection: Connection.Options,
  kind: Formats.Kind,
  id: string,
  query: { version?: number; lock?: boolean },
) {
  if (kind === "agent")
    return await connection.client.agent.export(id, {
      ...(query.version === undefined ? {} : { version: query.version }),
      ...(query.lock ? { lock: "true" } : {}),
    })
  return await connection.client.registry.export(id, query.version === undefined ? {} : { version: query.version })
}

async function latestVersion(connection: Connection.Options, kind: Formats.Kind, id: string, name: string) {
  const versions =
    kind === "agent" ? await connection.client.agent.versions(id) : await connection.client.registry.versions(id)
  const latest = versions.at(-1)
  if (!latest)
    throw new Errors.Cli(`${kind === "agent" ? "Agent" : kind} '${name}' has no published version to compare.`)
  return latest.version
}

async function resolveTarget(
  connection: Connection.Options,
  kind: Formats.Kind,
  input: { id?: string; name?: string },
): Promise<{ id: string; name?: string }> {
  if (input.id !== undefined) return { id: input.id }
  if (input.name === undefined) throw new Errors.Usage(`Pass --id <${kind}-id>, or use a name.`)
  const name = input.name
  if (name.startsWith(`${Id.prefixes[kind]}_`)) return { id: name }
  if (kind === "agent") {
    const matches = (await connection.client.agent.specs()).filter(
      (entry) => entry.spec.name.toLowerCase() === name.toLowerCase(),
    )
    if (matches.length > 1) throw new Errors.Cli(`Multiple agents are named '${name}'; pass --id.`)
    if (!matches[0]) throw new Errors.Cli(`No agent named '${name}' on the server.`)
    return { id: matches[0].spec.id, name: matches[0].spec.name }
  }
  const matches = (await connection.client.registry.list({ kind })).filter(
    (item) => item.name.toLowerCase() === name.toLowerCase(),
  )
  if (matches.length > 1) throw new Errors.Cli(`Multiple ${kind} items are named '${name}'; pass --id.`)
  if (!matches[0]) throw new Errors.Cli(`No ${kind} named '${name}' on the server.`)
  return { id: matches[0].id, name: matches[0].name }
}

function isKind(value: string): value is Formats.Kind {
  return (Formats.KINDS as readonly string[]).includes(value)
}

function kindOfId(value: string): Formats.Kind | undefined {
  return Formats.KINDS.find((kind) => value.startsWith(`${Id.prefixes[kind]}_`))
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

function writeErrors(io: Io, errors: readonly { path: (string | number)[]; message: string }[], json: boolean) {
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
