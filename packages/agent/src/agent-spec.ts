export * as AgentSpec from "./agent-spec"

import type { Agent as AgentContract } from "@xone/contracts/agent"
import { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { Knowledge } from "@xone/contracts/knowledge"
import { Memory } from "@xone/contracts/memory"
import type { Permission } from "@xone/contracts/permission"
import type { Provider } from "@xone/contracts/provider"
import type { Registry } from "@xone/contracts/registry"
import { Toolbox } from "@xone/contracts/toolbox"
import { Transform } from "@xone/contracts/transform"

import { Agent } from "./agent"
import { Input } from "./input"
import { Output } from "./output"
import { PermissionPolicy } from "./permission/policy"
import { Tool } from "./tool"
import { ToolSearch } from "./tool/search"
import { SkillTool } from "./tool/skill"
import { TaskTool } from "./tool/task"
import { TasksTool } from "./tool/tasks"

/** One published toolbox version, for resolving an agent's version selector. */
export interface ToolboxVersion {
  /** Integer build number recorded in pins. */
  build: number
  semver: Toolbox.SemVer
  deprecatedAt?: string | null
  yankedAt?: string | null
}

export interface ToolboxVersions {
  name: string
  versions: ToolboxVersion[]
  /** Optional channel pointers, by build number or exact semver. */
  channels?: Record<string, number | string>
}

export interface Catalog {
  /** Another stored agent, for `subagents`. */
  agent(id: string): { name: string; mode: AgentSpecContract.Info["mode"] } | undefined
  /** A registry item, for `prompts`, `skills` and `policies`. */
  item(id: string): Registry.Item | undefined
  /** A knowledge base, for `knowledgeBases`; its name and description help the model choose where to search. */
  knowledge?(id: string): { id: string; name: string; description: string } | undefined
  /**
   * Every tool of one published toolbox version, with its pin metadata, and a map from tool name to operation name
   * so a ref can select operations by name.
   */
  toolbox(
    id: string,
    version: number,
  ): { name: string; tools: Tool.Info[]; operations: Record<string, string> } | { error: string }
  /**
   * Published versions of a toolbox plus any channel pointers, so compile resolves version ranges and channels itself.
   * Without it only integer builds resolve through `toolbox`.
   */
  toolboxVersions?(id: string): ToolboxVersions | { error: string }
  /** The extracted text of a file attached to a skill. Called when the model reads it, not when compiling. */
  readFile(skillID: string, fileID: string): Promise<string>
  /** A Studio-managed model provider, for `provider`: its display name, models, per-model prices and capabilities. */
  provider?(id: string):
    | {
        name: string
        models: string[]
        pricing?: Record<string, { contextTokens?: number }>
        capabilities?: Record<string, Partial<Provider.Capabilities>>
      }
    | { error: string }
    | undefined
}

export interface Defaults {
  maxSteps: number
  /** Platform ceiling for an agent's step limit. Unset leaves the limit unclamped. */
  maxStepsCeiling?: number
  /** Platform ceiling for an agent's run token budget. Unset leaves the budget unclamped. */
  maxTokensCeiling?: number
  /** The ceiling: an agent's rules can only be as loose as these. */
  policy: Permission.Ruleset
  /** Tools whose approval is never remembered, for every agent. */
  noRemember: string[]
}

type Sources = Pick<AgentContract.Effective, "maxSteps" | "promptComponents" | "policies" | "ownRules">
export type Compiled =
  | { agent: Agent.Info; sources: Sources; warnings: AgentSpecContract.FieldError[] }
  | { errors: AgentSpecContract.FieldError[] }

type Path = AgentSpecContract.FieldError["path"]
type PromptPart = { text: string; label: Sources["promptComponents"][number] }

/** Maps legacy notes tool names in a ruleset's keys to the scoped memory tools that replaced them. */
export function normalizeRules(rules: Permission.Ruleset): Permission.Ruleset {
  return Object.fromEntries(Object.entries(rules).map(([tool, rule]) => [Toolbox.canonicalToolName(tool), rule]))
}

/** Maps legacy notes tool names in a `noRemember` list, keeping one entry per tool. */
export function normalizeNoRemember(names: readonly string[]): string[] {
  return [...new Set(names.map((name) => Toolbox.canonicalToolName(name)))]
}

/** Resolves a stored version selector against the published builds of one toolbox. */
export function resolveToolboxVersion(
  name: string,
  selector: number | Toolbox.VersionRange,
  versions: readonly ToolboxVersion[],
  channels: Readonly<Record<string, number | string>> = {},
): { build: number; semver: Toolbox.SemVer; warnings: string[] } | { error: string } {
  if (typeof selector === "number") {
    const version = versions.find((entry) => entry.build === selector)
    if (!version) return { error: `Toolbox '${name}' has no published version ${selector}` }
    return resolved(name, version)
  }
  if (/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(selector)) {
    const version = versions
      .filter((entry) => entry.semver === selector)
      .toSorted((left, right) => right.build - left.build)[0]
    if (!version) return { error: `Toolbox '${name}' has no published version ${selector}` }
    return resolved(name, version)
  }
  const tilde = /^~(\d+)\.(\d+)$/.exec(selector)
  if (tilde) {
    const major = Number(tilde[1])
    const minor = Number(tilde[2])
    const match = highest(
      versions.filter((entry) => {
        if (entry.yankedAt) return false
        const parsed = parseSemver(entry.semver)
        return parsed !== undefined && parsed[0] === major && parsed[1] === minor
      }),
    )
    if (!match) return noMatch(name, selector)
    return resolved(name, match)
  }
  const caret = /^\^(\d+)\.(\d+)$/.exec(selector)
  if (caret) {
    const major = Number(caret[1])
    const minor = Number(caret[2])
    const match = highest(
      versions.filter((entry) => {
        if (entry.yankedAt) return false
        const parsed = parseSemver(entry.semver)
        if (!parsed) return false
        if (major > 0) return parsed[0] === major && parsed[1] >= minor
        return parsed[0] === 0 && parsed[1] === minor
      }),
    )
    if (!match) return noMatch(name, selector)
    return resolved(name, match)
  }
  const pointed = channels[selector]
  if (pointed === undefined) return { error: `Toolbox '${name}' has no channel '${selector}'` }
  const version =
    typeof pointed === "number"
      ? versions.find((entry) => entry.build === pointed)
      : versions.find((entry) => entry.semver === pointed)
  if (!version) return { error: `Toolbox '${name}' channel '${selector}' points at missing version ${pointed}` }
  return resolved(name, version)
}

function noMatch(name: string, selector: string) {
  return { error: `Toolbox '${name}' has no published version matching '${selector}'` }
}

function resolved(name: string, version: ToolboxVersion) {
  const warnings: string[] = []
  if (version.deprecatedAt) warnings.push(`Toolbox '${name}' version ${version.semver} is deprecated`)
  if (version.yankedAt) warnings.push(`Toolbox '${name}' version ${version.semver} is yanked`)
  return { build: version.build, semver: version.semver, warnings }
}

function highest(versions: readonly ToolboxVersion[]): ToolboxVersion | undefined {
  return versions.toSorted((left, right) => compareSemver(right.semver, left.semver) || right.build - left.build)[0]
}

function parseSemver(text: string): [number, number, number] | undefined {
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(text)
  if (!match) return undefined
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

function compareSemver(left: string, right: string): number {
  const a = parseSemver(left) ?? [0, 0, 0]
  const b = parseSemver(right) ?? [0, 0, 0]
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2]
}

/** The registry item ID in a bare or structured part reference. */
export function partID(ref: AgentSpecContract.PartRef): string {
  if (typeof ref === "string") return ref
  if ("prompt" in ref) return ref.prompt
  if ("skill" in ref) return ref.skill
  return ref.policy
}

/** Turns a stored agent definition into an engine agent, or says which fields are wrong. */
export function compile(spec: AgentSpecContract.Info, catalog: Catalog, defaults: Defaults): Compiled {
  const errors: AgentSpecContract.FieldError[] = []
  const memory = spec.memory ?? Memory.DEFAULT_SETTINGS
  const memoryAllowed = (name: string) => {
    if (name === Memory.TOOL_NAMES.search) return memory.scope !== "none"
    if (name === Memory.TOOL_NAMES.save || name === Memory.TOOL_NAMES.forget || name === Memory.TOOL_NAMES.update)
      return memory.scope !== "none" && !memory.readOnly
    return true
  }
  const warnings: AgentSpecContract.FieldError[] = [...AgentSpecContract.boundViolations(spec)]
  const clamp = (value: number, ceiling: number | undefined, path: Path, label: string): number => {
    if (ceiling === undefined || value <= ceiling) return value
    warnings.push({
      path,
      message: `${label} ${value} exceeds the platform ceiling ${ceiling}; using ${ceiling}`,
    })
    return ceiling
  }
  const resolve = <K extends Registry.Kind>(kind: K, id: string, path: Path): Registry.Of<K>[] => {
    const item = catalog.item(id)
    if (item?.kind === kind) return [item as Registry.Of<K>]
    errors.push({ path, message: item ? `'${item.name}' is a ${item.kind}, not a ${kind}` : `Unknown ${kind} '${id}'` })
    return []
  }
  const prompts = spec.prompts.flatMap((ref, index) => resolve("prompt", partID(ref), ["prompts", index]))
  const skills = spec.skills.flatMap((ref, index) => resolve("skill", partID(ref), ["skills", index]))
  const policies = spec.policies.flatMap((ref, index) => resolve("policy", partID(ref), ["policies", index]))
  spec.guardrails.forEach((id, index) => resolve("guardrail", id, ["guardrails", index]))
  const knowledgeBases = (spec.knowledgeBases ?? []).flatMap((id, index) => {
    const found = catalog.knowledge?.(id)
    if (found) return [found]
    errors.push({ path: ["knowledgeBases", index], message: `Unknown knowledge base '${id}'` })
    return []
  })

  const pinTool = (tool: Tool.Info, fallback: { sourceID: string }): Tool.Info => {
    const pin = tool.pin ?? {
      sourceID: fallback.sourceID,
      toolName: tool.name,
      definitionHash: "",
    }
    return { ...tool, pin: { ...pin, toolName: tool.name, definitionHash: Tool.hash(tool) } }
  }
  const deferred: Tool.Info[] = []
  const discovered: { name: string; tools: Tool.Info[] }[] = []
  const tools = spec.tools.flatMap((ref, index): Tool.Info[] => {
    const fail = (message: string, ...path: (string | number)[]) => {
      errors.push({ path: ["tools", index, ...path], message })
      return []
    }
    if ("mcp" in ref) return fail("MCP server references are no longer supported; use a toolbox reference", "mcp")
    if ("toolbox" in ref) {
      let version: number
      if (catalog.toolboxVersions) {
        const info = catalog.toolboxVersions(ref.toolbox)
        if ("error" in info) return fail(info.error, "toolbox")
        const selected = resolveToolboxVersion(info.name, ref.version, info.versions, info.channels)
        if ("error" in selected) return fail(selected.error, typeof ref.version === "number" ? "toolbox" : "version")
        for (const warning of selected.warnings) warnings.push({ path: ["tools", index, "version"], message: warning })
        version = selected.build
      } else {
        if (typeof ref.version !== "number")
          return fail(`Toolbox '${ref.toolbox}' version range '${ref.version}' cannot be resolved`, "version")
        version = ref.version
      }
      const found = catalog.toolbox(ref.toolbox, version)
      if ("error" in found) return fail(found.error, "toolbox")
      const operationNames = new Set(Object.values(found.operations))
      const select = (name: string) => {
        if (operationNames.has(name)) return name
        const canonical = Toolbox.canonicalToolName(name)
        return operationNames.has(canonical) ? canonical : name
      }
      const selected = ref.tools?.map(select)
      const missing = (selected ?? []).filter((name) => !operationNames.has(name))
      if (missing.length) return fail(`Toolbox '${found.name}' has no operation ${missing.join(", ")}`, "tools")
      const wanted =
        selected === undefined
          ? undefined
          : new Set(
              Object.entries(found.operations)
                .filter(([, operation]) => selected.includes(operation))
                .map(([toolName]) => toolName),
            )
      const offered = (wanted ? found.tools.filter((tool) => wanted.has(tool.name)) : found.tools).filter((tool) =>
        memoryAllowed(tool.name),
      )
      const pinned = offered.map((tool) => pinTool(tool, { sourceID: `toolbox:${ref.toolbox}` }))
      if (ref.discover) {
        deferred.push(...pinned)
        if (pinned.length) discovered.push({ name: found.name, tools: pinned })
        return []
      }
      return pinned
    }
    return []
  })
  const loadable = skills.map((skill) => ({
    name: skill.name,
    description: skill.description,
    body: skill.spec.body,
    files: skill.spec.files.map((file) => ({
      name: file.name,
      chars: file.chars,
      read: () => catalog.readFile(skill.id, file.id),
    })),
  }))
  const visible = loadable.length ? [...tools, SkillTool.create(loadable)] : tools
  const all = [...visible, ...deferred]
  const names = all.map((tool) => tool.name)
  const reserved = deferred.length ? [...names, ToolSearch.NAME] : names
  const repeated = reserved.filter((name, index) => reserved.indexOf(name) !== index)
  if (repeated.length) errors.push({ path: ["tools"], message: `Tool name collision: ${repeated.join(", ")}` })

  const subagents = spec.subagents.flatMap((ref, index) => {
    const id = typeof ref === "string" ? ref : ref.agent
    const found = catalog.agent(id)
    if (found && found.mode !== "primary") return [id]
    const message = found ? `'${found.name}' has mode 'primary', so it cannot be a subagent` : `Unknown agent '${id}'`
    errors.push({ path: ["subagents", index], message })
    return []
  })
  if (spec.taskList && all.some((tool) => tool.name === TasksTool.NAME))
    errors.push({ path: ["tools"], message: `'${TasksTool.NAME}' is the built-in tool of the agent's task list` })
  if (subagents.length && names.includes(TaskTool.NAME))
    errors.push({ path: ["tools"], message: "An agent with subagents cannot also have a tool named 'task'" })
  if (spec.io?.input?.schema !== undefined) {
    const checked = Input.compile(spec.io.input.schema)
    if ("error" in checked) errors.push({ path: ["io", "input", "schema"], message: checked.error })
  }
  if (spec.io?.output?.schema !== undefined) {
    const checked = Output.compile(spec.io.output.schema)
    if ("error" in checked) errors.push({ path: ["io", "output", "schema"], message: checked.error })
    if (all.some((tool) => tool.name === Output.SUBMIT_RESULT))
      errors.push({ path: ["tools"], message: `'${Output.SUBMIT_RESULT}' is reserved for structured output runs` })
  }
  if (spec.provider === undefined && spec.model !== undefined)
    errors.push({ path: ["model"], message: "Select a model provider before selecting a model" })
  if (spec.fallbacks.length && spec.provider === undefined)
    errors.push({ path: ["fallbacks"], message: "Select a model provider before adding fallback models" })
  const providerInfo = spec.provider !== undefined ? catalog.provider?.(spec.provider) : undefined
  if (spec.provider !== undefined && catalog.provider) {
    if (!providerInfo) errors.push({ path: ["provider"], message: `Unknown model provider '${spec.provider}'` })
    else if ("error" in providerInfo) errors.push({ path: ["provider"], message: providerInfo.error })
    else if (spec.model !== undefined && !providerInfo.models.includes(spec.model))
      errors.push({
        path: ["model"],
        message: `Model '${spec.model}' is not available in provider '${providerInfo.name}'`,
      })
  }
  if (providerInfo && !("error" in providerInfo)) {
    const model = spec.model ?? providerInfo.models[0]
    const record = model === undefined ? undefined : providerInfo.capabilities?.[model]
    const ignored = (path: Path, message: string) => warnings.push({ path, message: `${message}; it is ignored` })
    if (spec.effort && record?.efforts && !record.efforts.includes(spec.effort))
      ignored(["effort"], `Model '${model}' does not take effort '${spec.effort}'`)
    if (spec.thinkingBudget !== undefined && record?.thinking === "none")
      ignored(["thinkingBudget"], `Model '${model}' does not take a thinking budget`)
    if (spec.thinkingBudget !== undefined && record?.thinking === "adaptive")
      warnings.push({
        path: ["thinkingBudget"],
        message: `Model '${model}' decides how much to think; the budget only turns thinking on`,
      })
    const limit = record?.maxOutputTokens
    if (limit !== undefined && spec.maxOutputTokens !== undefined && spec.maxOutputTokens > limit)
      warnings.push({
        path: ["maxOutputTokens"],
        message: `Model '${model}' replies with at most ${limit} tokens; using ${limit}`,
      })
  }
  const providerOf = catalog.provider
  if (spec.fallbacks.length && providerOf) {
    const primary = providerInfo && !("error" in providerInfo) ? providerInfo : undefined
    const primaryModel = primary ? (spec.model ?? primary.models[0]) : undefined
    const contextOf = (info: NonNullable<typeof primary>, model: string) =>
      info.capabilities?.[model]?.contextTokens ?? info.pricing?.[model]?.contextTokens
    const primaryContext = primary && primaryModel ? contextOf(primary, primaryModel) : undefined
    spec.fallbacks.forEach((fallback, index) => {
      const found = providerOf(fallback.provider)
      if (!found) {
        errors.push({
          path: ["fallbacks", index, "provider"],
          message: `Unknown model provider '${fallback.provider}'`,
        })
        return
      }
      if ("error" in found) {
        errors.push({ path: ["fallbacks", index, "provider"], message: found.error })
        return
      }
      if (!found.models.includes(fallback.model)) {
        errors.push({
          path: ["fallbacks", index, "model"],
          message: `Model '${fallback.model}' is not available in provider '${found.name}'`,
        })
        return
      }
      const price = found.pricing?.[fallback.model]
      if (!price)
        warnings.push({
          path: ["fallbacks", index, "model"],
          message: `Fallback model '${fallback.model}' has no price configured; its cost counts as 0`,
        })
      const context = contextOf(found, fallback.model)
      if (context !== undefined && primaryContext !== undefined && context < primaryContext / 2)
        warnings.push({
          path: ["fallbacks", index, "model"],
          message: `Fallback model '${fallback.model}' has a much smaller context (${context} tokens) than '${primaryModel}' (${primaryContext} tokens)`,
        })
    })
  }

  errors.push(
    ...Transform.issues(spec.transforms ?? [], {
      outputSchema: spec.io?.output?.schema !== undefined,
      tools: new Set(all.map((tool) => tool.name)),
    }),
  )

  if (errors.length) return { errors }
  // Fail-closed defaults by tool effect: reads allow, idempotent and unsafe calls ask. Explicit rules (including a
  // wildcard) win over those defaults. Destructive tools are never remembered by default.
  const effectRule = (tool: Tool.Info): Permission.Action => (Tool.effectOf(tool) === "read" ? "allow" : "ask")
  const baseRules = normalizeRules(defaults.policy)
  const toolboxNoRemember = all.filter((tool) => tool.risk === "destructive").map((tool) => tool.name)
  // Policies in order, then the agent's own rules: later keys replace earlier ones.
  const ownRules = [
    ...policies.map((policy) => normalizeRules(policy.spec.rules)),
    normalizeRules(spec.permission),
  ].reduce((merged, rules) => PermissionPolicy.merge(merged, rules), {})
  const noRemember = normalizeNoRemember([
    ...defaults.noRemember,
    ...toolboxNoRemember,
    ...policies.flatMap((policy) => policy.spec.noRemember),
  ])
  // Effect defaults apply only to tools no explicit rule covers. A wildcard in `explicit` decides every tool, so it
  // must not be shadowed by materialized per-tool defaults; it also beats the effect default itself.
  const withEffectDefaults = (rules: Permission.Ruleset, explicit: Permission.Ruleset = rules): Permission.Ruleset =>
    explicit["*"] === undefined
      ? {
          ...rules,
          ...Object.fromEntries(
            all.filter((tool) => rules[tool.name] === undefined).map((tool) => [tool.name, effectRule(tool)]),
          ),
        }
      : rules
  // The ceiling is the base with effect defaults for omitted tools; policies and the agent's own rules can then
  // tighten it, while a wildcard of theirs beats the agent-level effect defaults.
  const base = withEffectDefaults(baseRules)
  // An agent or policy wildcard decides every tool, so base per-tool rules must not leak into `own` and shadow it.
  const own = withEffectDefaults(ownRules["*"] === undefined ? { ...baseRules, ...ownRules } : ownRules, ownRules)
  const parts: PromptPart[] = [
    ...prompts.map((block): PromptPart => ({
      text: block.spec.body,
      label: { kind: "block", id: block.id, name: block.name },
    })),
    { text: spec.prompt, label: { kind: "agent" } },
  ]
  if (loadable.length) parts.push({ text: SkillTool.prompt(loadable), label: { kind: "skills" } })
  if (knowledgeBases.length && all.some((tool) => tool.name === Knowledge.TOOL_NAMES.search)) {
    const list = knowledgeBases.map((base) => `- ${base.name}: ${base.description || "(no description)"}`).join("\n")
    parts.push({
      text:
        `Knowledge bases you can search with the \`${Knowledge.TOOL_NAMES.search}\` tool:\n${list}\n` +
        "When your answer uses a passage from a knowledge base, cite its document name and quote the supporting text " +
        "so the reader can check the source.",
      label: { kind: "knowledge" },
    })
  }
  if (deferred.length)
    parts.push({
      text: discovered.map((entry) => ToolSearch.prompt(entry.tools, entry.name)).join("\n"),
      label: { kind: "tools" },
    })
  const included = parts.filter((part) => part.text.trim())
  const requestedSteps = spec.limits.maxSteps ?? defaults.maxSteps
  const maxSteps = clamp(requestedSteps, defaults.maxStepsCeiling, ["limits", "maxSteps"], "maxSteps")
  const sourceBudget = spec.limits.budget
  const budget =
    sourceBudget === undefined
      ? undefined
      : {
          ...sourceBudget,
          ...(sourceBudget.maxTokens === undefined
            ? {}
            : {
                maxTokens: clamp(
                  sourceBudget.maxTokens,
                  defaults.maxTokensCeiling,
                  ["limits", "budget", "maxTokens"],
                  "Token budget",
                ),
              }),
        }
  return {
    warnings,
    sources: {
      maxSteps: { value: maxSteps, source: spec.limits.maxSteps === undefined ? "server" : "agent" },
      promptComponents: included.map((part) => part.label),
      policies: policies.map((policy) => policy.name),
      ownRules: Object.keys(spec.permission).length > 0,
    },
    agent: Agent.define({
      id: spec.id,
      name: spec.name,
      description: spec.description,
      prompt: included.map((part) => part.text).join("\n\n"),
      ...sectionsOf(included),
      tools: visible,
      ...(deferred.length ? { deferred } : {}),
      // The base is the ceiling: effect defaults for omitted tools, explicit rules over those, policies and the
      // agent's own rules can only tighten it.
      permission: PermissionPolicy.strictest(base, own),
      ...(noRemember.length ? { noRemember } : {}),
      memory,
      ...(spec.taskList ? { taskList: true } : {}),
      ...(knowledgeBases.length ? { knowledgeBases: knowledgeBases.map((base) => base.id) } : {}),
      maxSteps,
      budget,
      ...(spec.io?.input === undefined ? {} : { input: spec.io.input }),
      ...(spec.io?.output === undefined ? {} : { output: spec.io.output }),
      mode: spec.mode,
      ...(spec.transforms?.length ? { transforms: spec.transforms } : {}),
      ...(spec.provider === undefined ? {} : { provider: spec.provider }),
      ...(spec.model === undefined ? {} : { model: spec.model }),
      ...(spec.effort === undefined ? {} : { effort: spec.effort }),
      ...(spec.thinkingBudget === undefined ? {} : { thinkingBudget: spec.thinkingBudget }),
      ...(spec.maxOutputTokens === undefined
        ? {}
        : {
            maxOutputTokens: clamp(
              spec.maxOutputTokens,
              defaults.maxTokensCeiling,
              ["maxOutputTokens"],
              "Output limit",
            ),
          }),
      ...(spec.fallbacks.length ? { fallbacks: spec.fallbacks.map((fallback) => ({ ...fallback })) } : {}),
      subagents,
      ...(spec.limits.maxDelegations === undefined ? {} : { maxDelegations: spec.limits.maxDelegations }),
    }),
  }
}

/** The skill and knowledge listings, which the context inspector accounts under their own categories. */
function sectionsOf(parts: readonly PromptPart[]): Pick<Agent.Info, "promptSections"> {
  const sections = parts.flatMap(({ text, label }) =>
    label.kind === "skills" || label.kind === "knowledge" ? [{ category: label.kind, text }] : [],
  )
  return sections.length ? { promptSections: sections } : {}
}
