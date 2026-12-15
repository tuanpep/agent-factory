export * as AgentSpec from "./agent-spec"

import type { Agent as AgentContract } from "@xone/contracts/agent"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import type { Permission } from "@xone/contracts/permission"
import type { Registry } from "@xone/contracts/registry"

import { Agent } from "./agent"
import type { Pack } from "./pack"
import { PermissionPolicy } from "./permission/policy"
import type { Tool } from "./tool"
import { SkillTool } from "./tool/skill"
import { TaskTool } from "./tool/task"

export interface Catalog {
  pack(name: string): Pack.Info | undefined
  /** Another stored agent, for `subagents`. */
  agent(id: string): { name: string; mode: AgentSpecContract.Info["mode"] } | undefined
  /** A registry item, for `prompts`, `skills`, `policies` and MCP tool refs. */
  item(id: string): Registry.Item | undefined
  /** The tools of a registry MCP server, or why it has none. */
  mcp(id: string): { tools: Tool.Info[] } | { error: string }
  /** The extracted text of a file attached to a skill. Called when the model reads it, not when compiling. */
  readFile(skillID: string, fileID: string): Promise<string>
}

export interface Defaults {
  maxSteps: number
  /** The ceiling: an agent's rules can only be as loose as these. */
  policy: Permission.Ruleset
  /** Tools whose approval is never remembered, for every agent. */
  noRemember: string[]
}

type Sources = Pick<AgentContract.Effective, "maxSteps" | "promptComponents" | "policies" | "ownRules">
export type Compiled = { agent: Agent.Info; sources: Sources } | { errors: AgentSpecContract.FieldError[] }

type Path = AgentSpecContract.FieldError["path"]
type PromptPart = { text: string; label: Sources["promptComponents"][number] }

/** Turns a stored agent definition into an engine agent, or says which fields are wrong. */
export function compile(spec: AgentSpecContract.Info, catalog: Catalog, defaults: Defaults): Compiled {
  const errors: AgentSpecContract.FieldError[] = []
  const resolve = <K extends Registry.Kind>(kind: K, id: string, path: Path): Registry.Of<K>[] => {
    const item = catalog.item(id)
    if (item?.kind === kind) return [item as Registry.Of<K>]
    errors.push({ path, message: item ? `'${item.name}' is a ${item.kind}, not a ${kind}` : `Unknown ${kind} '${id}'` })
    return []
  }
  const prompts = spec.prompts.flatMap((id, index) => resolve("prompt", id, ["prompts", index]))
  const skills = spec.skills.flatMap((id, index) => resolve("skill", id, ["skills", index]))
  const policies = spec.policies.flatMap((id, index) => resolve("policy", id, ["policies", index]))

  const tools = spec.tools.flatMap((ref, index): Tool.Info[] => {
    const fail = (message: string, ...path: (string | number)[]) => {
      errors.push({ path: ["tools", index, ...path], message })
      return []
    }
    if ("mcp" in ref) {
      const [server] = resolve("mcp", ref.mcp, ["tools", index, "mcp"])
      if (!server) return []
      const connected = catalog.mcp(ref.mcp)
      if ("error" in connected) return fail(`MCP server '${server.name}' is not connected: ${connected.error}`, "mcp")
      // Refs name tools without the prefix, so a server keeps its refs if its tools are prefixed differently later.
      const wanted = ref.tools?.map((name) => `${server.spec.prefix}_${name}`)
      const missing = (wanted ?? []).filter((name) => !connected.tools.some((tool) => tool.name === name))
      if (missing.length) return fail(`MCP server '${server.name}' has no tool ${missing.join(", ")}`, "tools")
      return wanted ? connected.tools.filter((tool) => wanted.includes(tool.name)) : connected.tools
    }
    const pack = catalog.pack(ref.pack)
    if (!pack) return fail(`Unknown tool pack '${ref.pack}'`, "pack")
    const options = pack.options.safeParse(ref.options ?? {})
    if (!options.success) return fail(options.error.issues.map((issue) => issue.message).join("; "), "options")
    const offered = pack.tools(options.data)
    const missing = (ref.tools ?? []).filter((name) => !offered.some((tool) => tool.name === name))
    if (missing.length) return fail(`Pack '${ref.pack}' has no tool ${missing.join(", ")}`, "tools")
    return ref.tools ? offered.filter((tool) => ref.tools!.includes(tool.name)) : offered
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
  const all = loadable.length ? [...tools, SkillTool.create(loadable)] : tools
  const names = all.map((tool) => tool.name)
  const repeated = names.filter((name, index) => names.indexOf(name) !== index)
  if (repeated.length) errors.push({ path: ["tools"], message: `Tool listed twice: ${repeated.join(", ")}` })

  const subagents = spec.subagents.flatMap((id, index) => {
    const found = catalog.agent(id)
    if (found && found.mode !== "primary") return [id]
    const message = found ? `'${found.name}' has mode 'primary', so it cannot be a subagent` : `Unknown agent '${id}'`
    errors.push({ path: ["subagents", index], message })
    return []
  })
  if (subagents.length && names.includes(TaskTool.NAME))
    errors.push({ path: ["tools"], message: "An agent with subagents cannot also have a tool named 'task'" })

  if (errors.length) return { errors }
  // Policies in order, then the agent's own rules: later keys replace earlier ones. The ceiling caps the result.
  const own = [...policies.map((policy) => policy.spec.rules), spec.permission].reduce(
    (merged, rules) => PermissionPolicy.merge(merged, rules),
    {},
  )
  const noRemember = [...new Set([...defaults.noRemember, ...policies.flatMap((policy) => policy.spec.noRemember)])]
  const parts: PromptPart[] = [
    ...prompts.map((block): PromptPart => ({
      text: block.spec.body,
      label: { kind: "block", id: block.id, name: block.name },
    })),
    { text: spec.prompt, label: { kind: "agent" } },
  ]
  if (loadable.length) parts.push({ text: SkillTool.prompt(loadable), label: { kind: "skills" } })
  const included = parts.filter((part) => part.text.trim())
  const maxSteps = spec.limits.maxSteps ?? defaults.maxSteps
  return {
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
      tools: all,
      // With no rules of its own the agent gets the policy as is.
      permission: PermissionPolicy.strictest(defaults.policy, PermissionPolicy.merge(defaults.policy, own)),
      ...(noRemember.length ? { noRemember } : {}),
      maxSteps,
      budget: spec.limits.budget,
      mode: spec.mode,
      subagents,
    }),
  }
}
