/**
 * AGE-120: the first release from an agent request to the audit export, on PostgreSQL with settings only, in enforce
 * mode, with workspace isolation on and off. All names and data are invented.
 */
import { afterEach, describe, expect, test } from "bun:test"

import type { Model } from "@xone/agent/model"
import { Toolbox } from "@xone/contracts/toolbox"

import { url as databaseURL } from "../../../packages/agent/test/lib/postgres"
import { releaseWorld } from "./lib/release-world"

const cleanup: (() => unknown)[] = []
afterEach(async () => {
  for (const stop of cleanup.splice(0).toReversed()) await stop()
})

const DAY_MARKER = "ERIN-PRIVATE"

/** Writes a file when the task says WRITE, and answers otherwise. Every model call costs one dollar. */
const model: Model.Info = {
  id: "scripted",
  generate: async (request) => {
    const last = request.messages.at(-1)
    const task = last?.role === "user" ? String(last.content) : ""
    const named = /WRITE (\S+)/.exec(task)?.[1]
    return {
      message: {
        role: "assistant",
        content: named ? "" : "Done.",
        ...(named
          ? {
              toolCalls: [
                {
                  id: `call_${crypto.randomUUID()}`,
                  name: "write_file",
                  arguments: JSON.stringify({ filename: named, content: `${DAY_MARKER} ${named}` }),
                },
              ],
            }
          : {}),
      },
      finishReason: named ? "tool_calls" : "stop",
      usage: { input: 1, output: 1, total: 2, cached: 0, cost: 1 },
    }
  },
}

describe.skipIf(!databaseURL)("first release story", () => {
  test.each([
    ["on", true],
    ["off", false],
  ])(
    "from agent request to audit export, workspace isolation %s",
    async (_, isolated) => {
      const w = await releaseWorld({ isolated, model, cleanup })
      const { admin, builder, backup, approver, erin, sam } = w

      // Nothing Erin does may reach Sam, checked again after each step.
      const privateTo = { sessions: [] as string[], runs: [] as string[] }
      const samSeesNothing = async () => {
        expect((await sam.client.session.list()).items).toEqual([])
        expect((await sam.client.run.list()).items.filter((run) => run.userID === erin.account.id)).toEqual([])
        const inbox = await sam.client.inbox.list()
        expect(inbox.items).toEqual([])
        const found = await sam.client.search.query({ q: DAY_MARKER })
        expect(JSON.stringify(found)).not.toContain(DAY_MARKER)
        for (const id of privateTo.sessions)
          await expect(sam.client.session.get(id)).rejects.toMatchObject({ status: 404 })
        for (const id of privateTo.runs) await expect(sam.client.run.get(id)).rejects.toMatchObject({ status: 404 })
        await expect(sam.client.audit.stream()).rejects.toMatchObject({ status: 403 })
      }

      // Governance is enforced and retention chosen before anyone works.
      const policy = w.retentionPolicy
      const preview = await admin.client.retention.preview({ policy })
      await admin.client.retention.apply({ policy, asOf: preview.asOf, digest: preview.digest })

      // The write tool's toolbox also needs a second person.
      const box = await admin.client.toolbox.create(
        Toolbox.Input.parse({
          name: "files",
          description: "Read inputs and save files.",
          prefix: "files",
          sources: [{ type: "native", tools: ["write_file"] }],
        }),
      )
      await admin.client.toolbox.submit(box.id, { expectedDraftVersion: box.draftVersion })
      const boxReview = (await approver.client.approval.list({ state: "pending" })).find(
        (item) => item.subjectID === box.id,
      )!
      await approver.client.approval.approve(boxReview.id, {})
      await admin.client.toolbox.maintainers(box.id, {
        maintainers: [admin.account.id],
        visibility: "org",
      })
      const version = (await admin.client.toolbox.get(box.id)).publishedVersion!

      // 1. A builder makes and tests an agent, submits it, and cannot approve it.
      const draft = await builder.client.agent.createDraft({
        name: "Order desk",
        description: "Keeps order notes.",
        prompt: "Keep order notes.",
        tools: [{ toolbox: box.id, version }],
        ownerID: builder.account.id,
        backupOwnerID: backup.account.id,
        purpose: "Keep notes about customer orders.",
      })
      const agentID = draft.id
      const testCase = await builder.client.agentTest.create(agentID, {
        name: "Answers",
        task: "Hello",
        assertions: [{ type: "finished_ok" }],
        script: [{ text: "Done." }],
      })
      expect(
        await builder.client.agentTest.run(agentID, {
          caseID: testCase.id,
          candidate: { agent: { draft: true }, overrides: [] },
          model: "scripted",
        }),
      ).toMatchObject({ status: "passed" })
      await builder.client.agent.publish(agentID, {})
      // Even with the approver duty, their own work is not theirs to decide.
      await admin.client.user.update(builder.account.id, { approver: true })
      await expect(builder.client.approval.approve(`${agentID}.1`, {})).rejects.toMatchObject({ status: 403 })
      await expect(erin.client.run.create({ agentID, task: "Hi" })).rejects.toThrow()

      // 2. A second person approves. An employee without access asks for it, gets it and uses it.
      await approver.client.approval.approve(`${agentID}.1`, { note: "Tested." })
      const [everyone] = await admin.client.agent.grants(agentID)
      await admin.client.agent.revokeGrant(agentID, everyone!.id)
      const listed = await admin.client.agent.record(agentID)
      await admin.client.agent.updateRecord(agentID, { listed: true, expectedRevision: listed.revision })
      await expect(erin.client.run.create({ agentID, task: "Hi" })).rejects.toThrow()
      const asked = await erin.client.agent.requestAccess(agentID, { reason: "I handle orders." })
      const askedItem = (await admin.client.inbox.list()).items.find((item) => item.access?.id === asked.id)
      expect(askedItem).toBeDefined()
      await admin.client.approval.approve(asked.id, { note: "Yes." })
      const first = await w.chat(erin, agentID, `${DAY_MARKER} how many orders?`)
      expect(first.run.status).toBe("completed")
      privateTo.sessions.push(first.sessionID)
      privateTo.runs.push(first.run.id)
      await samSeesNothing()

      // 3. Three waiting items, answered from the Inbox. Every write asks first, although the platform allows all.
      const writes = []
      for (const name of ["one.md", "two.md", "three.md"]) {
        const chat = await w.start(erin, agentID, `WRITE ${name}`)
        privateTo.sessions.push(chat.sessionID)
        privateTo.runs.push(chat.runID)
        writes.push(chat)
      }
      const waiting = await w.waitFor(
        async () => (await erin.client.inbox.list()).items.filter((item) => item.kind === "approval"),
        (items) => items.length === 3,
      )
      for (const chat of writes) expect(await erin.client.run.artifacts(chat.runID)).toEqual([])
      await samSeesNothing()
      await expect(sam.client.permission.reply(waiting[0]!.wait!.id, "once")).rejects.toThrow()
      for (const item of waiting) await erin.client.permission.reply(item.wait!.id, "once")
      for (const chat of writes) {
        expect((await w.finished(erin, chat.runID)).status).toBe("completed")
        expect(await erin.client.run.artifacts(chat.runID)).toHaveLength(1)
      }
      expect((await erin.client.inbox.list()).items.filter((item) => item.kind === "approval")).toEqual([])
      await samSeesNothing()

      // 4. The agent runs on a schedule under its own account and stops at its spending limit.
      const owned = await admin.client.agent.record(agentID)
      const acting = await admin.client.agent.actsAsRecord(agentID, {
        actsAs: "agent",
        expectedRevision: owned.revision,
      })
      expect(acting.principalID).toBeTruthy()
      // Only an admin may schedule a shared agent.
      if (isolated)
        await expect(
          builder.client.trigger.create(agentID, {
            kind: "cron",
            schedule: "* * * * *",
            taskTemplate: "x",
            runAs: builder.account.id,
          }),
        ).rejects.toMatchObject({ status: 403 })
      await admin.client.trigger.create(agentID, {
        kind: "cron",
        schedule: "* * * * *",
        taskTemplate: "Summarise the open orders",
        runAs: admin.account.id,
      })
      const spent = (await admin.client.spend.get()).agents.find((row) => row.id === agentID)!.spent.day
      await w.setQuota(agentID, spent + 0.5)
      const due = await w.app.triggers.runDue(new Date(Date.now() + 61_000))
      expect(due.started).toHaveLength(1)
      const scheduled = await w.finished(admin, due.started[0]!)
      expect(scheduled).toMatchObject({ status: "completed", principalID: acting.principalID })
      const next = await w.app.triggers.runDue(new Date(Date.now() + 181_000))
      expect(next.started).toHaveLength(1)
      const stopped = await w.finished(admin, next.started[0]!)
      expect(stopped).toMatchObject({ status: "budget_exceeded", principalID: acting.principalID })
      await samSeesNothing()

      // 5. The employee deletes a chat. A held chat is kept, and the run facts remain.
      await w.setQuota(agentID, 1000)
      const holder = await admin.client.retention.placeHold({
        target: { kind: "session", id: writes[0]!.sessionID },
        reason: "Order dispute.",
      })
      await erin.client.session.remove(first.sessionID)
      await erin.client.session.remove(writes[0]!.sessionID)
      await expect(erin.client.session.get(first.sessionID)).rejects.toMatchObject({ status: 404 })
      const held = await admin.client.retention.held(holder.id)
      expect(held.map((item) => item.sourceID)).toEqual([writes[0]!.sessionID])
      const facts = await admin.client.audit.runs({ limit: 100 })
      for (const runID of [first.run.id, writes[0]!.runID]) expect(facts.items.map((fact) => fact.runID)).toContain(runID)
      expect(JSON.stringify(facts)).not.toContain(DAY_MARKER)
      await samSeesNothing()

      // 6. An admin suspends the agent and lifts it, then disables its owner. The backup becomes owner.
      const live = await admin.client.agent.record(agentID)
      const suspended = await admin.client.agent.suspendRecord(agentID, {
        reason: "Checking a complaint.",
        expectedRevision: live.revision,
      })
      await expect(erin.client.run.create({ agentID, task: "Hi" })).rejects.toMatchObject({ status: 403 })
      await admin.client.agent.liftRecord(agentID, {
        reason: "Checked.",
        expectedRevision: suspended.revision,
      })
      await admin.client.user.update(builder.account.id, { disabled: true })
      const moved = await admin.client.agent.record(agentID)
      expect(moved).toMatchObject({ ownerID: backup.account.id, state: "active" })
      const confirmed = await admin.client.agent.confirmRecord(agentID, { expectedRevision: moved.revision })
      expect(confirmed.ownerConfirmedAt).toEqual(expect.any(String))
      const after = await w.chat(erin, agentID, "Still there?")
      expect(after.run.status).toBe("completed")
      privateTo.sessions.push(after.sessionID)
      privateTo.runs.push(after.run.id)
      await samSeesNothing()

      // 7. An admin exports the evidence for the version, and the audit.
      const evidence = await admin.client.agent.evidence(agentID, 1)
      expect(evidence).toMatchObject({
        approval: { by: { id: approver.account.id }, note: "Tested.", builtItToo: false },
      })
      expect(JSON.stringify(evidence)).not.toContain(DAY_MARKER)

      const records = await w.auditExport()
      expect(JSON.stringify(records)).not.toContain(DAY_MARKER)
      const decided = (action: string, target: string, actor?: string) =>
        expect(records).toContainEqual(
          expect.objectContaining({ action, target, ...(actor ? { actor } : {}) }),
        )
      decided("config.retention.policy_saved", expect.any(String), admin.account.id)
      decided("config.toolbox.approved", box.id, approver.account.id)
      decided("config.agent.approval_refused", agentID, builder.account.id)
      decided("config.agent.approved", agentID, approver.account.id)
      decided("config.agent.access_requested", asked.id, erin.account.id)
      decided("config.agent.access_approved", asked.id, admin.account.id)
      decided("config.agent.access_granted", agentID, admin.account.id)
      decided("config.retention.hold_placed", holder.id, admin.account.id)
      decided("config.agent.suspended", agentID, admin.account.id)
      decided("config.agent.lifted", agentID, admin.account.id)
      decided("user.disabled", builder.account.id, admin.account.id)
      decided("config.agent.owner_changed", agentID)
      const approvals = records.filter((record) => record.category === "approval" && record.actor === erin.account.id)
      expect(approvals.map((record) => record.runID).toSorted()).toEqual(writes.map((chat) => chat.runID).toSorted())
      expect(records.filter((record) => record.category === "write" && record.agentID === agentID)).toHaveLength(3)
      expect(records).toContainEqual(expect.objectContaining({ category: "run", runID: stopped.id }))
      await samSeesNothing()

      // The release checklist: a confirmed owner, enforce mode, retention chosen, and two people who can approve.
      for (const record of await admin.client.agent.records())
        if (record.scope !== "personal") expect(record.ownerConfirmedAt).toEqual(expect.any(String))
      expect((await admin.client.settings.get()).governance.mode).toBe("enforce")
      expect((await admin.client.retention.get()).policy).not.toBeNull()
      const deciders = (await admin.client.user.list()).filter(
        (user) => !user.disabled && (user.role === "admin" || user.approver),
      )
      expect(deciders.length).toBeGreaterThanOrEqual(2)
    },
    120_000,
  )
})
