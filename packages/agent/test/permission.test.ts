import { describe, expect, test } from "bun:test"

import type { Event } from "@xone/contracts/event"
import type { Permission as PermissionContract } from "@xone/contracts/permission"

import { Permission } from "../src/permission"
import { PermissionPolicy } from "../src/permission/policy"

describe("PermissionPolicy", () => {
  const ruleset = { "*": "allow", write_file: { "*": "ask", "report*.md": "allow", "expenses.csv": "deny" } } as const

  test("the tool's own key beats *, and the last matching pattern wins", () => {
    expect(PermissionPolicy.evaluate(ruleset, "read_file", "x")).toBe("allow")
    expect(PermissionPolicy.evaluate(ruleset, "write_file", "notes.md")).toBe("ask")
    expect(PermissionPolicy.evaluate(ruleset, "write_file", "report-2026.md")).toBe("allow")
    expect(PermissionPolicy.evaluate(ruleset, "write_file", "expenses.csv")).toBe("deny")
  })

  test("merge lets an agent's rules win for the keys it sets, and keeps the rest", () => {
    const merged = PermissionPolicy.merge(
      { "*": "allow", write_file: "ask" },
      { write_file: "allow", read_file: "deny" },
    )
    expect(merged).toEqual({ "*": "allow", write_file: "allow", read_file: "deny" })
    expect(PermissionPolicy.merge({ "*": "ask" })).toEqual({ "*": "ask" })
  })

  test("the strictest decision over all resources wins; no rule asks", () => {
    expect(PermissionPolicy.evaluateAll(ruleset, "write_file", ["report.md", "expenses.csv"])).toBe("deny")
    expect(PermissionPolicy.evaluate({}, "write_file")).toBe("ask")
  })

  test("with no matching rule the tool effect decides: read allows, idempotent and unsafe ask", () => {
    expect(PermissionPolicy.evaluate({}, "list_files", undefined, "read")).toBe("allow")
    expect(PermissionPolicy.evaluate({}, "orders_update", undefined, "idempotent")).toBe("ask")
    expect(PermissionPolicy.evaluate({}, "orders_create", undefined, "unsafe")).toBe("ask")
    expect(PermissionPolicy.evaluateAll({}, "orders_update", ["x"], "idempotent")).toBe("ask")
    expect(PermissionPolicy.evaluateSaved({}, [], "a", "list_files", [], undefined, "read")).toBe("allow")
    expect(PermissionPolicy.evaluateSaved({}, [], "a", "orders_update", [], undefined, "idempotent")).toBe("ask")
  })
})

describe("PermissionPolicy.evaluateSaved", () => {
  const rule = (overrides: Partial<PermissionContract.SavedRule>): PermissionContract.SavedRule => ({
    id: "rul_1",
    agentID: "a",
    tool: "write_file",
    pattern: "*",
    action: "allow",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  })
  const asks = { write_file: "ask" } as const

  test("a saved allow lifts ask to allow for its agent only", () => {
    const saved = [rule({})]
    expect(PermissionPolicy.evaluateSaved(asks, saved, "a", "write_file", ["x.md"])).toBe("allow")
    expect(PermissionPolicy.evaluateSaved(asks, saved, "b", "write_file", ["x.md"])).toBe("ask")
    expect(PermissionPolicy.evaluateSaved(asks, [rule({ agentID: null })], "b", "write_file", ["x.md"])).toBe("allow")
    expect(PermissionPolicy.evaluateSaved(asks, saved, "a", "read_file", ["x.md"])).toBe("ask")
  })

  test("a saved allow with a user covers only that user's runs; one without a user covers everyone", () => {
    const saved = [rule({ userID: "usr_a" })]
    expect(PermissionPolicy.evaluateSaved(asks, saved, "a", "write_file", ["x.md"], "usr_a")).toBe("allow")
    expect(PermissionPolicy.evaluateSaved(asks, saved, "a", "write_file", ["x.md"], "usr_b")).toBe("ask")
    expect(PermissionPolicy.evaluateSaved(asks, saved, "a", "write_file", ["x.md"])).toBe("ask")
    expect(PermissionPolicy.evaluateSaved(asks, [rule({})], "a", "write_file", ["x.md"], "usr_b")).toBe("allow")
  })

  test("it never overrides deny", () => {
    const denied = { write_file: { "*": "ask", "*.md": "deny" } } as const
    const saved = [rule({}), rule({ id: "rul_2", pattern: "x.md" })]
    expect(PermissionPolicy.evaluateSaved(denied, saved, "a", "write_file", ["x.md"])).toBe("deny")
    expect(PermissionPolicy.evaluateSaved({ write_file: "deny" }, saved, "a", "write_file", [])).toBe("deny")
  })

  test("every resource that asks needs its own saved rule", () => {
    const saved = [rule({ pattern: "a.md" })]
    expect(PermissionPolicy.evaluateSaved(asks, saved, "a", "write_file", ["a.md"])).toBe("allow")
    expect(PermissionPolicy.evaluateSaved(asks, saved, "a", "write_file", ["a.md", "b.md"])).toBe("ask")
    // An exact name is not a glob.
    expect(PermissionPolicy.evaluateSaved(asks, [rule({ pattern: "a*" })], "a", "write_file", ["ab"])).toBe("ask")
  })
})

describe("Permission gate", () => {
  const input = { runID: "run_1", callID: "c1", tool: "write_file", resources: ["a.md"], arguments: "{}" }
  const gate = (timeoutMs = 60_000) => {
    const published: Event.Input[] = []
    return {
      published,
      gate: Permission.create({
        ruleset: { write_file: "ask" },
        timeoutMs,
        publish: (_, event) => published.push(event),
      }),
    }
  }

  test("a scoped gate decides by its own rules", async () => {
    const { gate: base } = gate()
    const scoped = base.scoped({ write_file: "deny" })
    expect(await scoped.ask(input)).toEqual({ allowed: false, reason: "denied" })
    expect(base.scoped({ write_file: "allow" }).ask(input)).resolves.toEqual({ allowed: true })
  })

  test("a synchronous reply inside publish is not lost", async () => {
    const published: Event.Input[] = []
    const permission: Permission.Gate = Permission.create({
      ruleset: { write_file: "ask" },
      timeoutMs: 60_000,
      publish(_, event) {
        published.push(event)
        if (event.type === "permission.asked") permission.reply(event.request.id, "once")
      },
    })
    expect(await permission.ask(input)).toEqual({ allowed: true })
    expect(published.map((event) => event.type)).toEqual(["permission.asked", "permission.replied"])
  })

  test("always allows the approved resources for the rest of that run only", async () => {
    const ctx = gate()
    const first = ctx.gate.ask(input)
    await Bun.sleep(0)
    ctx.gate.reply(ctx.gate.list()[0]!.id, "always")
    await first
    expect(await ctx.gate.ask(input)).toEqual({ allowed: true })
    void ctx.gate.ask({ ...input, runID: "run_2" })
    await Bun.sleep(0)
    expect(ctx.gate.list("run_2")).toHaveLength(1)
  })

  test("always does not cover a resource that was not approved", async () => {
    const ctx = gate()
    const first = ctx.gate.ask({ ...input, resources: ["a.md", "b.md"] })
    await Bun.sleep(0)
    ctx.gate.reply(ctx.gate.list()[0]!.id, "always")
    await first
    expect(await ctx.gate.ask({ ...input, callID: "c2", resources: ["b.md"] })).toEqual({ allowed: true })
    const other = ctx.gate.ask({ ...input, callID: "c3", resources: ["secret.md"] })
    await Bun.sleep(0)
    expect(ctx.gate.list()).toHaveLength(1)
    const mixed = ctx.gate.ask({ ...input, callID: "c4", resources: ["a.md", "secret.md"] })
    await Bun.sleep(0)
    expect(ctx.gate.list()).toHaveLength(2)
    ctx.gate.release("run_1")
    await Promise.all([other, mixed])
  })

  test("always for a call with no resources covers the tool", async () => {
    const ctx = gate()
    const first = ctx.gate.ask({ ...input, resources: [] })
    await Bun.sleep(0)
    ctx.gate.reply(ctx.gate.list()[0]!.id, "always")
    await first
    expect(await ctx.gate.ask({ ...input, callID: "c2", resources: [] })).toEqual({ allowed: true })
  })

  test("no reply in time counts as rejected, and says so", async () => {
    const ctx = gate(10)
    expect(await ctx.gate.ask(input)).toEqual({ allowed: false, reason: "rejected" })
    expect(ctx.published.at(-1)).toMatchObject({ type: "permission.replied", reply: "reject", timedOut: true })
  })

  test("releasing a run rejects what it was waiting for", async () => {
    const ctx = gate()
    const decision = ctx.gate.ask(input)
    await Bun.sleep(0)
    ctx.gate.release("run_1")
    expect(await decision).toEqual({ allowed: false, reason: "rejected" })
    expect(ctx.gate.list()).toEqual([])
  })

  test("a rejection carries the user's message into the event and the decision", async () => {
    const ctx = gate()
    const decision = ctx.gate.ask(input)
    await Bun.sleep(0)
    ctx.gate.reply(ctx.gate.list()[0]!.id, "reject", "use report.md instead")
    expect(await decision).toEqual({ allowed: false, reason: "rejected", message: "use report.md instead" })
    expect(ctx.published.at(-1)).toMatchObject({
      type: "permission.replied",
      reply: "reject",
      message: "use report.md instead",
    })
  })

  test("a message with once or always is ignored", async () => {
    const ctx = gate()
    const decision = ctx.gate.ask(input)
    await Bun.sleep(0)
    ctx.gate.reply(ctx.gate.list()[0]!.id, "once", "ignored")
    expect(await decision).toEqual({ allowed: true })
    expect(ctx.published.at(-1)).not.toHaveProperty("message")
  })

  test("a rejection without a message has none", async () => {
    const ctx = gate()
    const decision = ctx.gate.ask(input)
    await Bun.sleep(0)
    ctx.gate.reply(ctx.gate.list()[0]!.id, "reject")
    expect(await decision).toEqual({ allowed: false, reason: "rejected" })
    expect(ctx.published.at(-1)).not.toHaveProperty("message")
  })

  test("an edit with once returns the new arguments and records original and edited", async () => {
    const ctx = gate()
    const decision = ctx.gate.ask(input)
    await Bun.sleep(0)
    const edited = JSON.stringify({ content: "fixed" })
    ctx.gate.reply(ctx.gate.list()[0]!.id, "once", undefined, undefined, { arguments: edited })
    expect(await decision).toEqual({ allowed: true, arguments: edited })
    expect(ctx.published.at(-1)).toMatchObject({
      type: "permission.replied",
      reply: "once",
      edit: { original: "{}", edited },
    })
  })

  test("a rejection ignores an edit", async () => {
    const ctx = gate()
    const decision = ctx.gate.ask(input)
    await Bun.sleep(0)
    ctx.gate.reply(ctx.gate.list()[0]!.id, "reject", "never mind", undefined, { arguments: "{}" })
    expect(await decision).toEqual({ allowed: false, reason: "rejected", message: "never mind" })
    expect(ctx.published.at(-1)).not.toHaveProperty("edit")
  })

  describe("questions", () => {
    const question = { runID: "run_1", callID: "c1", question: "Which file?", choices: ["a.md", "b.md"] }

    test("askQuestion publishes input.requested and waits for an answer", async () => {
      const ctx = gate()
      const asked = ctx.gate.askQuestion(question)
      await Bun.sleep(0)
      const request = ctx.gate.questions("run_1")[0]!
      expect(ctx.published[0]).toMatchObject({ type: "input.requested", request: { ...question } })
      expect(request.id).toStartWith("inp_")
      expect(ctx.gate.answerQuestion(request.id, "a.md")).toBe(true)
      expect(await asked).toEqual({ answer: "a.md", timedOut: false })
      expect(ctx.published.at(-1)).toMatchObject({
        type: "input.replied",
        requestID: request.id,
        callID: "c1",
        answer: "a.md",
        timedOut: false,
      })
      expect(ctx.gate.questions()).toEqual([])
      expect(ctx.gate.answerQuestion(request.id, "again")).toBe(false)
    })

    test("a synchronous answer inside publish is not lost", async () => {
      const published: Event.Input[] = []
      let gate: Permission.Gate
      gate = Permission.create({
        ruleset: {},
        timeoutMs: 60_000,
        publish(_, event) {
          published.push(event)
          if (event.type === "input.requested") gate.answerQuestion(event.request.id, "yes")
        },
      })
      expect(await gate.askQuestion({ runID: "run_1", callID: "c1", question: "Ready?" })).toEqual({
        answer: "yes",
        timedOut: false,
      })
      expect(published.map((event) => event.type)).toEqual(["input.requested", "input.replied"])
    })

    test("no answer within the permission timeout ends the question", async () => {
      const ctx = gate(10)
      expect(await ctx.gate.askQuestion(question)).toEqual({ answer: null, timedOut: true })
      expect(ctx.published.at(-1)).toMatchObject({ type: "input.replied", answer: null, timedOut: true })
    })

    test("releasing a run ends what it was waiting for", async () => {
      const ctx = gate()
      const asked = ctx.gate.askQuestion(question)
      await Bun.sleep(0)
      ctx.gate.release("run_1")
      expect(await asked).toEqual({ answer: null, timedOut: false })
      expect(ctx.gate.questions()).toEqual([])
    })
  })

  describe("saved approvals", () => {
    const withSaved = () => {
      const rules: PermissionContract.SavedRule[] = []
      const published: Event.Input[] = []
      const base = Permission.create({
        ruleset: { write_file: "ask" },
        timeoutMs: 60_000,
        publish: (_, event) => published.push(event),
        saved: { list: async () => rules, add: async (rule) => void rules.push(rule) },
      })
      return { rules, published, base, gate: base.scoped({ write_file: "ask" }, "a") }
    }
    const answer = async (
      ctx: ReturnType<typeof withSaved>,
      remember?: boolean,
      reply: "always" | "once" = "always",
    ) => {
      const decision = ctx.gate.ask({ ...input, resources: ["a.md", "b.md"] })
      await Bun.sleep(0)
      ctx.base.reply(ctx.base.list()[0]!.id, reply, undefined, remember)
      return decision
    }

    test("always with remember saves one rule per resource", async () => {
      const ctx = withSaved()
      expect(await answer(ctx, true)).toEqual({ allowed: true })
      expect(ctx.rules.map((rule) => [rule.agentID, rule.tool, rule.pattern, rule.action])).toEqual([
        ["a", "write_file", "a.md", "allow"],
        ["a", "write_file", "b.md", "allow"],
      ])
      expect(ctx.published.at(-1)).toMatchObject({ type: "permission.replied", remembered: true })
    })

    test("a call with no resources saves a tool-wide rule, once", async () => {
      const ctx = withSaved()
      const bare = { ...input, resources: [] }
      const first = ctx.gate.ask(bare)
      await Bun.sleep(0)
      ctx.base.reply(ctx.base.list()[0]!.id, "always", undefined, true)
      await first
      expect(ctx.rules.map((rule) => rule.pattern)).toEqual(["*"])
      // Asking again is allowed by the saved rule: no new request, no duplicate.
      expect(await ctx.gate.ask({ ...bare, runID: "run_2" })).toEqual({ allowed: true })
      expect(ctx.base.list()).toEqual([])
    })

    test("always without remember, once, and reject save nothing", async () => {
      const ctx = withSaved()
      const plain = withSaved()
      await answer(plain, false)
      expect(plain.rules).toEqual([])
      await answer(ctx, true, "once")
      const rejected = ctx.gate.ask(input)
      await Bun.sleep(0)
      ctx.base.reply(ctx.base.list()[0]!.id, "reject", undefined, true)
      await rejected
      expect(ctx.rules).toEqual([])
      expect(ctx.published.filter((event) => event.type === "permission.replied" && "remembered" in event)).toEqual([])
    })

    test("a tool in noRemember treats always as once: nothing saved, and the next call asks again", async () => {
      const ctx = withSaved()
      const locked = ctx.base.scoped({ write_file: "ask" }, "a", ["write_file"])
      const first = locked.ask(input)
      await Bun.sleep(0)
      ctx.base.reply(ctx.base.list()[0]!.id, "always", undefined, true)
      expect(await first).toEqual({ allowed: true })
      expect(ctx.rules).toEqual([])
      void locked.ask(input)
      await Bun.sleep(0)
      expect(ctx.base.list("run_1")).toHaveLength(1)
    })

    test("a saved rule cannot auto-allow a tool in noRemember, while direct allow rules still apply", async () => {
      const ctx = withSaved()
      await answer(ctx, true)
      expect(ctx.rules).not.toEqual([])
      const locked = ctx.base.scoped({ write_file: "ask" }, "a", ["write_file"])
      const asked = locked.ask({ ...input, runID: "run_2" })
      await Bun.sleep(0)
      expect(ctx.base.list("run_2")).toHaveLength(1)
      ctx.base.reply(ctx.base.list("run_2")[0]!.id, "reject")
      expect(await asked).toEqual({ allowed: false, reason: "rejected" })
      const allowed = ctx.base.scoped({ write_file: "allow" }, "a", ["write_file"])
      expect(await allowed.ask({ ...input, runID: "run_3" })).toEqual({ allowed: true })
    })

    test("a saved rule applies to a later run of the same agent, not to another agent", async () => {
      const ctx = withSaved()
      await answer(ctx, true)
      expect(await ctx.gate.ask({ ...input, runID: "run_2", resources: ["a.md"] })).toEqual({ allowed: true })
      const other = ctx.base.scoped({ write_file: "ask" }, "b")
      void other.ask({ ...input, runID: "run_3", resources: ["a.md"] })
      await Bun.sleep(0)
      expect(ctx.base.list("run_3")).toHaveLength(1)
    })

    test("a remembered approval records its user and does not cover another user's run", async () => {
      const ctx = withSaved()
      const alice = ctx.base.scoped({ write_file: "ask" }, "a", [], undefined, "usr_alice")
      const decision = alice.ask(input)
      await Bun.sleep(0)
      ctx.base.reply(ctx.base.list()[0]!.id, "always", undefined, true)
      await decision
      expect(ctx.rules.map((rule) => rule.userID)).toEqual(["usr_alice"])
      expect(await alice.ask({ ...input, runID: "run_2" })).toEqual({ allowed: true })
      const bob = ctx.base.scoped({ write_file: "ask" }, "a", [], undefined, "usr_bob")
      void bob.ask({ ...input, runID: "run_3" })
      await Bun.sleep(0)
      expect(ctx.base.list("run_3")).toHaveLength(1)
    })

    test("deny still denies despite a saved rule", async () => {
      const ctx = withSaved()
      await answer(ctx, true)
      const denying = ctx.base.scoped({ write_file: "deny" }, "a")
      expect(await denying.ask({ ...input, runID: "run_2", resources: ["a.md"] })).toEqual({
        allowed: false,
        reason: "denied",
      })
    })
  })
})
