export * as AgentTestIsolation from "./agent-test-isolation"

import { Agent } from "@xone/agent/agent"
import type { Guard } from "@xone/agent/guard"
import { Tool } from "@xone/agent/tool"
import { SkillTool } from "@xone/agent/tool/skill"
import type { AgentTest } from "@xone/contracts/agent-test"
import { Id } from "@xone/contracts/id"
import type { Knowledge } from "@xone/contracts/knowledge"
import { Native } from "@xone/tools/native"

import { Artifacts } from "./artifacts"
import { ArtifactStore } from "./artifact-store"
import { FileStore } from "./file-store"
import { MemoryStore } from "./memory-store"

/** Built-in tools that touch only the run's own files and memory, which a test gives it fresh. */
const LOCAL = new Set([
  "list_files",
  "read_file",
  "write_file",
  "memory_save",
  "memory_search",
  "memory_forget",
  "memory_update",
  "get_current_time",
])

export interface Options {
  testCase: Pick<AgentTest.Case, "script" | "dataset" | "approvals">
  model: AgentTest.Model
  /** The native toolbox source of a tool, when it is one of the platform's built-in tools. */
  nativeSource: (tool: Tool.Info) => string | undefined
  /** The guardrail behind a compiled guard. */
  guardrail: (id: string) => { name: string; type: string } | undefined
}

/**
 * The walls around one test run. Every tool that could reach outside the run is replaced, at the point where it is
 * bound to the agent, by the case's fixtures; anything no fixture answers is refused and noted. Files and memory are
 * the run's own, and nothing here can resolve a secret or open a connection.
 */
export function create(options: Options) {
  const { testCase } = options
  const strict = testCase.script !== undefined || testCase.dataset !== undefined || testCase.approvals !== undefined
  const unmatched: string[] = []
  const artifacts = Artifacts.create({ store: ArtifactStore.memory(), files: FileStore.memory(), writes: true })
  const memory = MemoryStore.memory()
  const used = new Map<AgentTest.Fixture, number>()
  const approvals = [...(testCase.approvals ?? [])]
  const documents = new Map<string, { knowledgeBaseID: string; documentID: string }>()

  function cited(citations: NonNullable<AgentTest.Fixture["citations"]>): Knowledge.Citation[] {
    return citations.map((citation, index) => {
      const ids = documents.get(citation.document) ?? {
        knowledgeBaseID: Id.create("knowledgeBase"),
        documentID: Id.create("knowledgeDocument"),
      }
      documents.set(citation.document, ids)
      return {
        ...ids,
        knowledgeBaseName: "Test fixture",
        documentName: citation.document,
        chunkIndex: index,
        text: citation.text,
      }
    })
  }

  function fixtureFor(tool: string, input: unknown) {
    const found = testCase.dataset?.fixtures.find(
      (fixture) =>
        fixture.tool === tool &&
        (fixture.times === undefined || (used.get(fixture) ?? 0) < fixture.times) &&
        (fixture.match === undefined || contains(input, fixture.match)),
    )
    if (found) used.set(found, (used.get(found) ?? 0) + 1)
    return found
  }

  /** The same definition, answering from fixtures. Nothing of the original that could reach a service is kept. */
  function replaced(tool: Tool.Info): Tool.Info {
    return {
      ...tool,
      prepareInput: undefined,
      connections: undefined,
      lookup: undefined,
      rebindRemote: undefined,
      async execute(input) {
        const fixture = fixtureFor(tool.name, input)
        if (!fixture) {
          unmatched.push(`tool: ${tool.name}`)
          throw new Tool.Error(`This is a test run and no fixture answers '${tool.name}'. The call was not sent.`)
        }
        if (fixture.outcome === "error") throw new Tool.Error(fixture.output || "The service refused the call.")
        if (fixture.outcome === "timeout")
          throw new Tool.Error(fixture.output || "The service did not answer in time.", { unknown: true })
        return fixture.citations ? { output: fixture.output, citations: cited(fixture.citations) } : fixture.output
      },
    }
  }

  function local(tool: Tool.Info): Tool.Info {
    // The skill tool is made from the agent's own skills and calls nothing outside the platform.
    if (tool.name === SkillTool.NAME) return tool
    const sourceID = LOCAL.has(tool.name) ? options.nativeSource(tool) : undefined
    if (sourceID === undefined) return replaced(tool)
    const [own] = Native.tools({
      workspaceDir: "",
      artifacts,
      memory,
      source: { type: "native", id: sourceID, name: sourceID, tools: [tool.name as never], allowHosts: [] },
    })
    return own ? { ...own, pin: tool.pin } : replaced(tool)
  }

  function guarded(guard: Guard.Guard): Guard.Guard {
    const item = options.guardrail(guard.id)
    // A classifier is a model call, which a run with the agent's model makes anyway.
    if (!item || (item.type !== "http" && !(item.type === "classifier" && options.model === "scripted"))) return guard
    return {
      ...guard,
      stream: undefined,
      check: () => {
        const fixture = testCase.dataset?.guardrails.find(
          (entry) => entry.guardrail === guard.id || entry.guardrail === item.name,
        )
        if (!fixture) {
          unmatched.push(`guardrail: ${item.name}`)
          return { action: "block", reason: "This is a test run and no fixture answers this guardrail." }
        }
        return fixture.action === "allow" ? { action: "allow" } : { action: fixture.action, reason: "Test fixture" }
      },
    }
  }

  const agents = new Map<Agent.Info, Agent.Info>()
  function agent(source: Agent.Info): Agent.Info {
    const known = agents.get(source)
    if (known) return known
    const isolated: Agent.Info = { ...source }
    agents.set(source, isolated)
    isolated.tools = source.tools.map(local)
    if (source.deferred) isolated.deferred = source.deferred.map(local)
    if (source.children) isolated.children = source.children.map(agent)
    if (source.guards) isolated.guards = source.guards.map(guarded)
    return isolated
  }

  /** How to answer an approval request: nothing lets it expire. */
  function approve(tool: string): "once" | "reject" | undefined {
    if (!strict) return "once"
    const index = approvals.findIndex((step) => step.tool === tool)
    if (index < 0) {
      unmatched.push(`approval: ${tool}`)
      return "reject"
    }
    const [step] = approvals.splice(index, 1)
    return step!.reply === "timeout" ? undefined : step!.reply
  }

  return {
    /** Set when the case states what answers its calls, so an unanswered one is a failure. */
    strict,
    unmatched,
    artifacts,
    agent,
    approve,
    /** Short, so that a request left to expire does so at once. */
    permissionTimeoutSeconds: testCase.approvals?.some((step) => step.reply === "timeout") ? 0.2 : undefined,
  }
}

/** Whether `value` holds everything in `expected`. Objects may hold more; arrays and primitives must be equal. */
export function contains(value: unknown, expected: unknown): boolean {
  if (Array.isArray(expected))
    return (
      Array.isArray(value) &&
      value.length === expected.length &&
      expected.every((item, index) => contains(value[index], item))
    )
  if (expected && typeof expected === "object")
    return (
      !!value &&
      typeof value === "object" &&
      !Array.isArray(value) &&
      Object.entries(expected).every(([key, item]) => contains((value as Record<string, unknown>)[key], item))
    )
  return value === expected
}
