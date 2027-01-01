export * as AgentTests from "./agent-tests"

import type { Agent } from "@xone/agent/agent"
import type { Config } from "@xone/agent/config"
import { Guardrail } from "@xone/agent/guardrail"
import { Host } from "@xone/agent/host"
import type { Model } from "@xone/agent/model"
import { ModelCapabilities } from "@xone/agent/model/capabilities"
import { ScriptedModel } from "@xone/agent/model/scripted"
import { Store } from "@xone/agent/store"
import type { Tool } from "@xone/agent/tool"
import type { AgentSpec as AgentSpecContract } from "@xone/contracts/agent-spec"
import { AgentTest } from "@xone/contracts/agent-test"
import { Spend } from "@xone/contracts/spend"
import type { Auth } from "@xone/contracts/auth"
import { Id } from "@xone/contracts/id"
import type { Registry } from "@xone/contracts/registry"
import type { Run } from "@xone/contracts/run"
import { Release as ReleaseContract } from "@xone/contracts/release"
import type { Settings } from "@xone/contracts/settings"
import { SharedExample } from "@xone/contracts/shared-example"

import type { AgentStore } from "./agent-store"
import { AgentTestAssertions } from "./agent-test-assertions"
import { AgentTestConversation } from "./agent-test-conversation"
import { AgentTestIsolation } from "./agent-test-isolation"
import type { AgentTestStore } from "./agent-test-store"
import { AgentTestTrials } from "./agent-test-trials"
import type { Builder } from "./builder"
import { CaseDrafts } from "./case-drafts"
import { message, redactText, zodErrors, type ReleasedAgent } from "./domains/shared"
import { Hash } from "./hash"
import type { KnowledgeBases } from "./knowledge-bases"
import type { ProviderStore } from "./provider-store"
import type { RegistryStore } from "./registry-store"
import { Release } from "./release"
import { ReleaseGate } from "./release-gate"
import type { TestSpendStore } from "./test-spend-store"
import type { Toolboxes } from "./toolboxes"

type FieldError = AgentSpecContract.FieldError

/** Everything agent tests need from the Builder. Functions are read at call time, so settings and providers stay live. */
export interface Input {
  config: Config.Resolved
  /** The app's fixed model, used by a case run that has no script. */
  model?: Model.Info
  store: AgentTestStore.Store
  /** What trials cost. The test budget and the release forecast read it. */
  testSpend: TestSpendStore.Store
  agents: Pick<AgentStore.Store, "version">
  registryStore: Pick<RegistryStore.Store, "version">
  knowledge: Pick<Awaited<ReturnType<typeof KnowledgeBases.create>>, "excerpts">
  /** The live registry of saved agents. */
  registry: Agent.Registry
  /** The agent's spec as saved now. */
  spec: (agentID: string) => AgentSpecContract.Info | undefined
  specRevision: (agentID: string) => number | undefined
  item: (id: string) => Registry.Item | undefined
  itemAtVersion: (
    live: Registry.Item,
    record: RegistryStore.VersionRecord,
  ) => { item: Registry.Item } | { error: string }
  resolveNode: (
    spec: AgentSpecContract.Info,
    context: { partVersions?: ReadonlyMap<string, number> },
  ) => { node: ReleaseContract.Node } | { errors: FieldError[] }
  compileNode: (
    node: ReleaseContract.Node,
    spec: AgentSpecContract.Info,
    run: { agentVersion?: number },
  ) => { errors: FieldError[] } | { agent: Agent.Info }
  withPartVersions: (node: ReleaseContract.Node, versions: ReadonlyMap<string, number>) => ReleaseContract.Node
  versionsOf: Awaited<ReturnType<typeof Toolboxes.create>>["versionsOf"]
  settings: () => Settings.Info
  provider: (id: string) => ProviderStore.Record["info"] | undefined
  providerKey: (id: string) => string | undefined
  providerKeyError: (id: string) => string | undefined
  currentProvider: NonNullable<NonNullable<Parameters<typeof Host.create>[2]>["currentProvider"]>
  /** A Studio provider's model, for judges and simulated users. */
  providerModel: (providerID: string, model?: string) => Model.Info
  /** The model an agent's own spec selects. */
  modelFor: (spec: AgentSpecContract.Info) => Model.Info
  toolNames: (agent: Agent.Info) => string[]
  redactionValues: () => string[]
  requireMaintainer: (agentID: string, actor: Auth.Actor) => void
  /** Saved cases and their runs stay inside the agent's workspace. */
  requireReader: (agentID: string, actor: Auth.Actor) => void
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  /** Why this agent may not start a Studio test. */
  agentRefusal?: (agentID: string) => string | undefined
  /** Why a Studio test that is already going must stop before its next step. */
  authorize?: (run: Run.Info) => Promise<string | undefined>
}

const BUDGET_USED_UP = "The test budget is used up"

export function create(deps: Input) {
  const { store } = deps
  /** Agent test runs execute one at a time so concurrent callers never interleave scripted model replies. */
  let agentTestQueue: Promise<unknown> = Promise.resolve()

  async function generateCases(
    agentID: string,
    raw: AgentTest.GenerateInput,
    actor?: Auth.Actor,
  ): Promise<AgentTest.Drafts | { errors: FieldError[] } | undefined> {
    const spec = deps.spec(agentID)
    if (!spec) return undefined
    if (actor) deps.requireMaintainer(agentID, actor)
    const parsed = AgentTest.GenerateInput.safeParse(raw)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const { count } = parsed.data
    const agent = deps.registry.get(agentID)
    const secrets = deps.redactionValues()
    const excerpts = (
      await deps.knowledge.excerpts(spec.knowledgeBases ?? [], actor?.id, CaseDrafts.EXCERPT_CHARS)
    ).map((excerpt) => ({ ...excerpt, text: redactText(excerpt.text, secrets) }))
    const documents = [...new Set(excerpts.map((excerpt) => excerpt.document))]
    const tools = agent ? deps.toolNames(agent) : []
    const messages = CaseDrafts.messages(
      {
        description: redactText(spec.description ?? "", secrets),
        prompt: redactText(agent?.prompt ?? spec.prompt ?? "", secrets),
        tools,
        excerpts,
      },
      count,
    )
    const response = await deps
      .modelFor(spec)
      .generate({ messages, outputSchema: CaseDrafts.SCHEMA, signal: AbortSignal.timeout(120_000) })
      .catch((cause: unknown) => ({ failed: redactText(message(cause), deps.redactionValues()) }))
    if ("failed" in response) return { errors: [{ path: ["model"], message: response.failed }] }
    const judge =
      spec.provider !== undefined && deps.providerKey(spec.provider) !== undefined ? spec.provider : undefined
    const drafts = CaseDrafts.parse(redactText(response.message.content ?? "", deps.redactionValues()), {
      count,
      tools,
      documents,
      ...(judge ? { judge } : {}),
    })
    if (!drafts.length)
      return { errors: [{ path: ["model"], message: "The model returned no usable test case. Try again." }] }
    const cost = response.usage?.cost
    return AgentTest.Drafts.parse({ drafts, documents, ...(cost === undefined ? {} : { cost }) })
  }

  /** One run of a case on a definition nobody has stored, such as a promotion's candidate. Keeps no record. */
  function runCandidate(spec: AgentSpecContract.Info, testCase: AgentTest.Case, model: AgentTest.Model) {
    const next = agentTestQueue.then(() =>
      runAgentTestCase(
        spec.id,
        { caseID: testCase.id, candidate: { agent: { draft: true } }, model },
        { spec, testCase },
      ),
    )
    agentTestQueue = next.catch(() => undefined)
    return next
  }

  /** One test run at a time. */
  function queueAgentTest(agentID: string, input: Parameters<typeof runAgentTestCase>[1]) {
    const next = agentTestQueue.then(() => runAgentTestCase(agentID, input))
    agentTestQueue = next.catch(() => undefined)
    return next
  }

  /**
   * Compiles a candidate (draft or published agent version plus optional part pins), runs the saved case as many times
   * as it asks, evaluates assertions over each run's events, and stores one redacted record. Does not publish agents or registry items, and does
   * not move labels.
   */
  async function runAgentTestCase(
    agentID: string,
    raw: {
      caseID: string
      candidate: {
        agent: { version: number } | { draft: true }
        overrides?: AgentTest.PartOverride[]
      }
      model?: AgentTest.Model
    },
    /** A definition and case that are stored nowhere, so nothing about the run is stored either. */
    adhoc?: { spec: AgentSpecContract.Info; testCase: AgentTest.Case },
  ): Promise<AgentTest.Run | { errors: FieldError[] } | undefined> {
    if (!deps.spec(agentID)) return undefined
    const parsed = AgentTest.RunInput.safeParse(raw)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const input = parsed.data
    const testCase = adhoc?.testCase ?? (await store.getCase(agentID, input.caseID))
    if (!testCase) return undefined
    const createRun: typeof store.createRun = adhoc ? async (_, run) => run : store.createRun
    const updateRun: typeof store.updateRun = adhoc ? async (_, run) => run : store.updateRun

    const createdAt = new Date().toISOString()
    const facts = {
      caseRevision: testCase.revision,
      fixtureRevision: { revision: testCase.datasetRevision, hash: datasetHash(testCase.dataset) },
    }
    let manifest: ReleaseContract.Manifest | undefined
    const runID = Id.create("agentTestRun")
    let identity: AgentTest.Identity | undefined
    const baseRun = (): AgentTest.Run =>
      AgentTest.Run.parse({
        id: runID,
        caseID: testCase.id,
        candidate: input.candidate,
        model: input.model,
        ...(identity ? { identity } : {}),
        ...(manifest ? { manifest } : {}),
        ...facts,
        status: "pending",
        results: [],
        createdAt,
        finishedAt: null,
      })

    const finish = async (
      status: AgentTest.RunStatus,
      results: AgentTest.AssertionResult[] = [],
      error?: string,
    ): Promise<AgentTest.Run> => {
      const secrets = deps.redactionValues()
      const record = AgentTest.Run.parse(
        redactValue(
          {
            ...baseRun(),
            status,
            results,
            ...(error === undefined ? {} : { error }),
            finishedAt: new Date().toISOString(),
          },
          secrets,
        ),
      )
      return createRun(agentID, record)
    }

    const identityOf = (target: AgentTest.Identity["target"]): AgentTest.Identity => ({
      target,
      compiler: ReleaseContract.COMPILER,
      caseHash: ReleaseGate.caseHash(testCase),
    })

    let agentSpec: AgentSpecContract.Info
    let agentVersion: number | undefined
    let release: ReleaseContract.Info | undefined
    if ("draft" in input.candidate.agent) {
      const draft = adhoc?.spec ?? deps.spec(agentID)
      if (!draft) return undefined
      agentSpec = draft
      identity = identityOf({ kind: "draft", revision: deps.specRevision(agentID) ?? 1, hash: Hash.agent(draft) })
    } else {
      const record = await deps.agents.version(agentID, input.candidate.agent.version)
      if (!record) return finish("error", [], `Agent has no published version ${input.candidate.agent.version}`)
      agentSpec = record.spec
      agentVersion = record.version
      release = record.release
      identity = identityOf({ kind: "version", version: record.version, hash: record.hash })
    }

    const overrideVersions = new Map<string, number>()
    for (const [index, override] of input.candidate.overrides.entries()) {
      const live = deps.item(override.id)
      if (!live || live.kind !== override.kind)
        return finish("error", [], `Override ${index}: unknown ${override.kind} '${override.id}'`)
      const version = await deps.registryStore.version(override.id, override.version)
      if (!version)
        return finish(
          "error",
          [],
          `Override ${index}: ${override.kind} '${live.name}' has no version ${override.version}`,
        )
      const restored = deps.itemAtVersion(live, version)
      if ("error" in restored) return finish("error", [], `Override ${index}: ${restored.error}`)
      overrideVersions.set(override.id, override.version)
    }

    // A release is tested as published; anything else is resolved now, the same way publishing would.
    const resolved = release
      ? { node: deps.withPartVersions(release.manifest.agent, overrideVersions) }
      : deps.resolveNode(agentSpec, { partVersions: overrideVersions })
    const failed = (errors: FieldError[]) =>
      finish("error", [], errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
    if ("errors" in resolved) return failed(resolved.errors)
    const compiled = deps.compileNode(resolved.node, agentSpec, { agentVersion })
    if ("errors" in compiled) return failed(compiled.errors)
    manifest = ReleaseContract.Manifest.parse({ compiler: ReleaseContract.COMPILER, agent: resolved.node })
    identity = { ...identity!, digest: Release.digest(manifest) }

    await createRun(agentID, {
      ...baseRun(),
      status: "running",
    })

    const digest = identity.digest ?? null
    const attempt = async () => {
      const budget = await testBudget()
      if (budget !== undefined && budget <= 0) throw new Error(BUDGET_USED_UP)
      const found = await runAgentTestTrial(testCase, input.model, agentSpec, compiled.agent, budget)
      if (found.spent.cost > 0)
        await deps.testSpend.add({
          agentID,
          testRunID: runID,
          digest,
          cost: found.spent.cost,
          at: new Date().toISOString(),
        })
      return found
    }
    try {
      const summary = await AgentTestTrials.run(testCase, attempt, (spent) => redactText(spent, deps.redactionValues()))
      const finished = AgentTest.Run.parse(
        redactValue({ ...baseRun(), ...summary, finishedAt: new Date().toISOString() }, deps.redactionValues()),
      )
      return (await updateRun(agentID, finished)) ?? finished
    } catch (cause) {
      const secrets = deps.redactionValues()
      const failed = AgentTest.Run.parse(
        redactValue(
          { ...baseRun(), status: "error", error: message(cause), finishedAt: new Date().toISOString() },
          secrets,
        ),
      )
      return (await updateRun(agentID, failed)) ?? failed
    }
  }

  /** Dollars tests may still spend, by the tighter of the day and the month. Undefined when tests have no budget. */
  async function testBudget(): Promise<number | undefined> {
    const limit = deps.settings().quotas.tests
    const left = await Promise.all(
      Spend.WINDOWS.flatMap((window) => {
        const max = limit && Spend.maxOf(limit, window)
        if (max === undefined) return []
        return [
          deps.testSpend
            .list({ since: Spend.windowStart(window, new Date()) })
            .then((entries) => max - entries.reduce((sum, entry) => sum + entry.cost, 0)),
        ]
      }),
    )
    return left.length ? Math.min(...left) : undefined
  }

  /** One run of a case behind fresh walls: its own fixtures, files, memory, approvals and store. */
  async function runAgentTestTrial(
    testCase: AgentTest.Case,
    model: AgentTest.Model,
    agentSpec: AgentSpecContract.Info,
    compiled: Agent.Info,
    budget: number | undefined,
  ): Promise<AgentTestTrials.Attempt> {
    const isolation = AgentTestIsolation.create({
      testCase,
      model,
      nativeSource: nativeSourceOf,
      guardrail: (id) => {
        const item = deps.item(id)
        return item?.kind === "guardrail" ? { name: item.name, type: item.spec.type } : undefined
      },
    })
    const candidate = isolation.agent(compiled)
    const testAgents: Agent.Registry = {
      get: (id) => {
        if (id === agentSpec.id) return candidate
        const other = deps.registry.get(id)
        return other && isolation.agent(other)
      },
      list: () => [
        candidate,
        ...deps.registry.list().flatMap((agent) => (agent.id === agentSpec.id ? [] : [isolation.agent(agent)])),
      ],
      default: () => candidate,
    }
    const testStore = Store.memory()
    // Scripted checks wiring with a fixed model; agent uses the candidate's configured provider (never options.model).
    const scripted = () =>
      testCase.script
        ? ScriptedModel.create(testCase.script.map((reply) => ({ ...reply }))).model
        : (deps.model ?? ScriptedModel.create([{ text: "" }]).model)
    const testHost = Host.create(deps.config, testAgents, {
      currentProvider: deps.currentProvider,
      store: testStore,
      ...(deps.agentRefusal ? { agentRefusal: deps.agentRefusal } : {}),
      ...(deps.authorize ? { authorize: deps.authorize } : {}),
      workspaceFiles: async (runID) =>
        (await isolation.artifacts.listWorkspace(runID)).map((file) => ({
          filename: file.filename,
          mediaType: file.mediaType,
        })),
      ...(model === "scripted" ? { model: scripted() } : {}),
      settings: (agent?: Host.Choice): Host.Settings => {
        const stored = {
          ...deps.settings(),
          ...(agent as ReleasedAgent | undefined)?.release,
          // Test cases run one at a time on their own engine, outside the platform's run limits.
          runLimits: {},
          // A test budget replaces every other spending limit: a test never counts against the agent or a person.
          ...(budget === undefined ? {} : { quotas: { user: {}, agent: {}, company: { daily: budget } } }),
          ...(isolation.permissionTimeoutSeconds === undefined
            ? {}
            : { permissionTimeoutSeconds: isolation.permissionTimeoutSeconds }),
        }
        const choice = stored.compaction.model
        const summary =
          choice === undefined
            ? undefined
            : (() => {
                const info = deps.provider(choice.provider)
                const apiKey = deps.providerKey(choice.provider)
                if (!info || apiKey === undefined) return undefined
                const price = info.pricing?.[choice.model]
                return {
                  kind: info.kind,
                  api: info.api,
                  providerID: choice.provider,
                  model: choice.model,
                  capabilities: ModelCapabilities.of(info, choice.model),
                  apiKey,
                  ...(info.baseUrl ? { baseURL: info.baseUrl } : {}),
                  ...(price ? { price } : {}),
                }
              })()
        const base = {
          ...stored,
          compaction: {
            ...(stored.compaction.triggerTokens === undefined
              ? {}
              : { triggerTokens: stored.compaction.triggerTokens }),
            keepRecent: stored.compaction.keepRecent,
            ...(summary ? { model: summary } : {}),
          },
        }
        if (!agent?.provider) return base
        const info = deps.provider(agent.provider)
        const apiKey = deps.providerKey(agent.provider)
        const model = agent.model ?? info?.models[0]
        if (!info || apiKey === undefined || model === undefined) return base
        const price = info.pricing?.[model]
        return {
          ...base,
          provider: {
            kind: info.kind,
            api: info.api,
            model,
            capabilities: ModelCapabilities.of(info, model),
            apiKey,
            ...(info.baseUrl ? { baseURL: info.baseUrl } : {}),
            ...(price ? { price } : {}),
          },
        }
      },
    })
    // Approvals are answered by the case's script; permission.asked is recorded either way.
    testHost.engine.subscribeAll((event) => {
      if (event.type !== "permission.asked") return
      const reply = isolation.approve(event.request.tool)
      if (reply) void testHost.engine.permission.reply(event.request.id, reply)
    })

    // Turns after the first continue a session, which needs a title of its own so that none is generated.
    const session = testCase.conversation
      ? await testHost.engine.createSession({ agentID: agentSpec.id, title: testCase.name })
      : undefined
    const secrets = deps.redactionValues()
    const redact = (text: string) => redactText(text, secrets)
    const { outcome, runs, latencyMs, transcript, cut } = await AgentTestConversation.run({
      task: testCase.task,
      conversation: testCase.conversation,
      redact,
      userModel: (user) => deps.providerModel(user.provider, user.model),
      unanswered: () => isolation.strict && isolation.unmatched.length > 0,
      async send(message, turn) {
        const started = performance.now()
        const outcome = await testHost.engine.run({
          task: message,
          ...(turn && session ? {} : { agentID: agentSpec.id }),
          ...(session ? { sessionID: session.id } : {}),
        })
        const latencyMs = Math.round(performance.now() - started)
        return { outcome, latencyMs, runs: await testRuns(testStore, outcome.runID) }
      },
    })
    const files = await Promise.all(runs.map((run) => isolation.artifacts.list(run.info.id)))
    const results = await AgentTestAssertions.evaluate(
      testCase.assertions,
      {
        outcome,
        runs,
        files: [...new Set(files.flat().map((file) => file.filename))],
        latencyMs,
        guardrailName: (id) => deps.item(id)?.name,
      },
      {
        task: testCase.task,
        judgeModel: (assertion) => deps.providerModel(assertion.provider, assertion.model),
        redact,
        skipJudge: isolation.strict && isolation.unmatched.length > 0,
        ...(transcript ? { transcript } : {}),
      },
    )
    const unmatched = [...new Set(isolation.unmatched)]
    return {
      results,
      spent: outcome.usage,
      latencyMs,
      unmatched,
      incomplete: isolation.strict && unmatched.length > 0,
      ...(outcome.stopReason === "quota" && budget !== undefined
        ? { cut: BUDGET_USED_UP }
        : cut === undefined
          ? {}
          : { cut }),
      ...(transcript ? { transcript } : {}),
    }
  }

  /** The run under test and every run it delegated to, with what each recorded. */
  async function testRuns(store: Store.Store, runID: string): Promise<AgentTestAssertions.Evidence["runs"]> {
    const info = await store.get(runID)
    if (!info) return []
    const [events, writes, children] = await Promise.all([
      store.events(runID),
      store.writes(runID),
      store.children(runID),
    ])
    const nested = await Promise.all(children.map((child) => testRuns(store, child.id)))
    return [{ info, events, writes }, ...nested.flat()]
  }

  /** The native source a compiled tool came from, when its toolbox holds the platform's built-in tools. */
  function nativeSourceOf(tool: Tool.Info) {
    const { toolboxID, toolboxVersion, sourceID } = tool.pin ?? {}
    if (toolboxID === undefined) return undefined
    const source = deps.versionsOf(toolboxID).find((entry) => entry.version === toolboxVersion)?.spec.sources[0]
    return source?.type === "native" && source.id === sourceID ? source.id : undefined
  }

  /** Validates the Studio provider and model references of judges and a simulated user before a case is saved. */
  function agentTestReferenceErrors(testCase: Pick<AgentTest.Case, "assertions" | "conversation">): FieldError[] {
    const referenceErrors = (ref: { provider: string; model?: string }, path: FieldError["path"]): FieldError[] => {
      const info = deps.provider(ref.provider)
      if (!info) return [{ path: [...path, "provider"], message: `Unknown model provider '${ref.provider}'` }]
      const keyError = deps.providerKeyError(ref.provider)
      if (keyError) return [{ path: [...path, "provider"], message: keyError }]
      if (ref.model !== undefined && !info.models.includes(ref.model))
        return [
          {
            path: [...path, "model"],
            message: `Model '${ref.model}' is not available in provider '${info.name}'`,
          },
        ]
      return []
    }
    return [
      ...testCase.assertions.flatMap((assertion, index) =>
        assertion.type === "judge" ? referenceErrors(assertion, ["assertions", index]) : [],
      ),
      ...(testCase.conversation?.type === "simulated" ? referenceErrors(testCase.conversation, ["conversation"]) : []),
    ]
  }

  /** Cases are written and run by whoever may change the agent. */
  const requireWrite = (agentID: string, actor: Auth.Actor | undefined) => {
    if (actor && deps.spec(agentID)) deps.requireMaintainer(agentID, actor)
  }
  const requireRead = (agentID: string, actor: Auth.Actor | undefined) => {
    if (actor && deps.spec(agentID)) deps.requireReader(agentID, actor)
  }

  /** Known secrets and personal data out of text a person is about to share. */
  async function clean(text: string, agentID: string) {
    const guards = Guardrail.memoryDefaults(deps.redactionValues)
    let content = redactText(text, deps.redactionValues())
    for (const guard of guards) {
      const verdict = await guard.check({ stage: "memory.write", content, runID: "", agentID })
      if (verdict.action === "redact") content = verdict.content
    }
    return content
  }

  const judgeOf = (agentID: string) => {
    const provider = deps.spec(agentID)?.provider
    return provider !== undefined && deps.providerKey(provider) !== undefined ? provider : undefined
  }

  const agentTests: Builder.Info["agentTests"] = {
    previewExample: async (agentID, input) => {
      if (!deps.spec(agentID)) return undefined
      return {
        task: (await clean(input.task, agentID)).slice(0, SharedExample.MAX_TASK),
        answer: (await clean(input.answer, agentID)).slice(0, SharedExample.MAX_ANSWER),
        rating: input.rating,
      }
    },
    shareExample: async (agentID, input, rating) => {
      if (!deps.spec(agentID)) return undefined
      const note = input.note?.trim() ? await clean(input.note.trim(), agentID) : undefined
      return store.createExample(
        SharedExample.Info.parse({
          id: Id.create("sharedExample"),
          agentID,
          task: (await clean(input.task, agentID)).slice(0, SharedExample.MAX_TASK),
          answer: (await clean(input.answer, agentID)).slice(0, SharedExample.MAX_ANSWER),
          ...(note ? { note: note.slice(0, SharedExample.MAX_NOTE) } : {}),
          rating,
          createdAt: new Date().toISOString(),
        }),
      )
    },
    examples: async (agentID, actor) => {
      requireWrite(agentID, actor)
      if (!deps.spec(agentID)) return undefined
      const judge = judgeOf(agentID)
      return (await store.listExamples(agentID)).map((example) => ({
        ...example,
        draft: CaseDrafts.fromExample(example, judge),
      }))
    },
    removeExample: async (agentID, exampleID, actor) => {
      requireWrite(agentID, actor)
      return store.removeExample(agentID, exampleID)
    },
    generate: generateCases,
    list: async (agentID, actor) => {
      requireRead(agentID, actor)
      return deps.spec(agentID) ? store.listCases(agentID) : undefined
    },
    get: async (agentID, caseID, actor) => {
      requireRead(agentID, actor)
      return store.getCase(agentID, caseID)
    },
    create: (agentID, input, actor) =>
      deps.serialize(async () => {
        if (!deps.spec(agentID)) return undefined
        requireWrite(agentID, actor)
        const parsed = AgentTest.CaseInput.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const referenceErrors = agentTestReferenceErrors(parsed.data)
        if (referenceErrors.length) return { errors: referenceErrors }
        const now = new Date().toISOString()
        return store.createCase(
          AgentTest.Case.parse({
            ...parsed.data,
            id: Id.create("agentTest"),
            agentID,
            revision: 1,
            datasetRevision: 1,
            createdAt: now,
            updatedAt: now,
          }),
        )
      }),
    update: (agentID, caseID, input, actor) =>
      deps.serialize(async () => {
        requireWrite(agentID, actor)
        const existing = await store.getCase(agentID, caseID)
        if (!existing) return undefined
        const parsed = AgentTest.CaseInput.safeParse(input)
        if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
        const referenceErrors = agentTestReferenceErrors(parsed.data)
        if (referenceErrors.length) return { errors: referenceErrors }
        // An update replaces the case, so an optional field left out is removed.
        const { conversation, script, dataset, approvals, trials, passRate, ...kept } = existing
        return store.updateCase(
          AgentTest.Case.parse({
            ...kept,
            ...parsed.data,
            revision: existing.revision + 1,
            datasetRevision:
              existing.datasetRevision + (datasetHash(parsed.data.dataset) === datasetHash(dataset) ? 0 : 1),
            updatedAt: new Date().toISOString(),
          }),
        )
      }),
    remove: (agentID, caseID, actor) =>
      deps.serialize(async () => {
        requireWrite(agentID, actor)
        return store.removeCase(agentID, caseID)
      }),
    run: async (agentID, input, actor) => {
      requireWrite(agentID, actor)
      return queueAgentTest(agentID, input)
    },
    runs: async (agentID, caseID, actor) => {
      requireRead(agentID, actor)
      if (!deps.spec(agentID)) return undefined
      if (!(await store.getCase(agentID, caseID))) return undefined
      return store.listRuns(agentID, caseID)
    },
    getRun: async (agentID, runID, actor) => {
      requireRead(agentID, actor)
      return store.getRun(agentID, runID)
    },
  }

  return {
    agentTests,
    /** One run of a case at once, outside the queue. */
    runCase: runAgentTestCase,
    /** One run of a case, after the runs queued before it. */
    run: queueAgentTest,
    runCandidate,
  }
}

/** Identifies a dataset's content; a case without one has the empty dataset's. */
function datasetHash(dataset: AgentTest.Dataset | undefined) {
  return Hash.sha256(AgentTest.Dataset.parse(dataset ?? {}))
}

function redactValue(value: unknown, secrets: readonly string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets)
  if (Array.isArray(value)) return value.map((item) => redactValue(item, secrets))
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [key, redactValue(item, secrets)]),
    )
  return value
}
