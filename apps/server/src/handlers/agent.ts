import { Engine } from "@xone/agent/engine"
import { Api } from "@xone/contracts/api"
import type { AgentRecord } from "@xone/contracts/agent-record"
import type { AgentSpec } from "@xone/contracts/agent-spec"
import type { Auth } from "@xone/contracts/auth"
import type { Builder } from "@xone/builder/builder"
import type { Channels } from "@xone/builder/channels"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function agentHandlers(app: Builder.Info, identity?: IdentityStore.Store, channels?: Channels.Service) {
  const channelAgents = async () =>
    new Set(((await channels?.list()) ?? []).flatMap((binding) => (binding.disabledAt ? [] : [binding.agentID])))
  const lookupNames = async () =>
    identity
      ? new Map((await identity.listUsers()).map((account) => [account.id, account.name]))
      : new Map<string, string>()
  return (
    new Hono()
      .get(Api.routes.agent.directory.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.agent.directory.query)
        if ("response" in query) return query.response
        return Http.json(await app.directory(query.data.q, Middleware.actorOf(c)))
      })
      .post(Api.routes.agent.requestAccess.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.requestAccess.body)
        if ("response" in input) return input.response
        const saved = await app.accessRequests.request(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!saved) return missing()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved, 201)
      })
      .get(Api.routes.agent.accessRequests.path, async (c) =>
        Http.json(await app.accessRequests.mine(Middleware.actorOf(c))),
      )
      .get(Api.routes.agent.list.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.agent.list.query)
        if ("response" in query) return query.response
        const actor = Middleware.actorOf(c)
        const published = [...app.engine.summaries(), ...(query.data.maintained ? app.agents.unlisted(actor) : [])]
        const listed = [
          ...published,
          ...app.myAgents.summaries(actor).filter((own) => !published.some((agent) => agent.id === own.id)),
        ]
        const allowed = new Set(
          app.workspaces.visible(
            "agent",
            listed.map((agent) => agent.id),
            actor,
            query.data.workspaceID,
          ),
        )
        return Http.json(
          listed.filter(
            (agent) => allowed.has(agent.id) && app.grants.mayUse(agent.id, actor) && !app.myAgents.trial(agent.id),
          ),
        )
      })
      .get(Api.routes.agent.personalRights.path, async (c) =>
        Http.json(await app.personalAgents.rights(Middleware.actorOf(c).id)),
      )
      .get(Api.routes.agent.personalDefinition.path, async (c) => {
        const found = await app.agents.personalDefinition(c.req.param("agentID"), Middleware.actorOf(c))
        return found ? Http.json(found) : missing()
      })
      .post(Api.routes.agent.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.create.body)
        if ("response" in input) return input.response
        return createAgent(app, input.data, Middleware.actorOf(c), false)
      })
      .post(Api.routes.agent.suggest.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.suggest.body)
        if ("response" in input) return input.response
        const result = await app.agents.suggest(input.data, Middleware.actorOf(c))
        return "errors" in result ? Http.invalid(result.errors) : Http.json(result)
      })
      .post(Api.routes.agent.createDraft.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.createDraft.body)
        if ("response" in input) return input.response
        return createAgent(app, input.data, Middleware.actorOf(c), true)
      })
      .get(Api.routes.agent.get.path, async (c) => {
        const actor = Middleware.actorOf(c)
        const agentID = c.req.param("agentID")
        if (!app.grants.mayUse(agentID, actor)) return missing()
        const found = app.agents.get(agentID, actor)
        return found ? Http.json(namedDetail(found, await lookupNames())) : missing()
      })
      .get(Api.routes.agent.tierObserve.path, async (c) =>
        Http.json(await app.governance.observe(Middleware.actorOf(c))),
      )
      .get(Api.routes.agent.releaseObserve.path, async (c) =>
        Http.json(await app.governance.releases(Middleware.actorOf(c))),
      )
      .get(Api.routes.agent.registry.path, async (c) =>
        Http.json(await app.agentRegistry(Middleware.actorOf(c), await channelAgents()), 200, {
          "Cache-Control": "no-store",
        }),
      )
      .get(Api.routes.agent.records.path, (c) => Http.json(app.agentRecords.list(Middleware.actorOf(c))))
      .get(Api.routes.agent.recordPeople.path, async (c) =>
        Http.json(await app.agentRecords.people(Middleware.actorOf(c))),
      )
      .get(Api.routes.agent.grants.path, (c) => {
        const found = app.grants.list(c.req.param("agentID"), Middleware.actorOf(c))
        return found ? Http.json(found) : missing()
      })
      .post(Api.routes.agent.grant.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.grant.body)
        if ("response" in input) return input.response
        const saved = await app.grants.grant(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!saved) return missing()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved, 201)
      })
      .delete(Api.routes.agent.revokeGrant.path, async (c) => {
        const removed = await app.grants.revoke(c.req.param("agentID"), c.req.param("grantID"), Middleware.actorOf(c))
        return removed ? Http.empty() : missing()
      })
      .get(Api.routes.agent.record.path, (c) => {
        const found = app.agentRecords.get(c.req.param("agentID"), Middleware.actorOf(c))
        return found ? Http.json(found) : missing()
      })
      .put(Api.routes.agent.updateRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.updateRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.update(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .post(Api.routes.agent.actsAsRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.actsAsRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.actsAs(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .put(Api.routes.agent.tierRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.tierRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.setTier(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .put(Api.routes.agent.exposureRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.exposureRecord.body)
        if ("response" in input) return input.response
        return recordResult(
          await app.agentRecords.setExposure(c.req.param("agentID"), input.data, Middleware.actorOf(c)),
        )
      })
      .post(Api.routes.agent.confirmRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.confirmRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.confirm(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .post(Api.routes.agent.pauseRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.pauseRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.pause(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .post(Api.routes.agent.resumeRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.resumeRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.resume(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .post(Api.routes.agent.suspendRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.suspendRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.suspend(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .post(Api.routes.agent.liftRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.liftRecord.body)
        if ("response" in input) return input.response
        return recordResult(await app.agentRecords.lift(c.req.param("agentID"), input.data, Middleware.actorOf(c)))
      })
      .post(Api.routes.agent.shutdownRecord.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.shutdownRecord.body)
        if ("response" in input) return input.response
        const actor = Middleware.actorOf(c)
        const saved = await app.agentRecords.shutdown(c.req.param("agentID"), input.data, actor)
        // An admin holds no rights over a personal agent's keys; being shut down already refuses them every run.
        if (saved && "agentID" in saved && !app.personalAgents.hidden(saved.agentID, actor.id)) {
          const keys = await app.agentKeys.list(saved.agentID, actor)
          await Promise.all(
            keys
              .filter((key) => key.revokedAt === null)
              .map((key) => app.agentKeys.revoke(saved.agentID, key.id, actor)),
          )
          if (saved.principalID) await app.connections.disablePrincipal(saved.principalID)
        }
        return recordResult(saved)
      })
      .put(Api.routes.agent.update.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.update.body)
        if ("response" in input) return input.response
        const saved = await app.agents.update(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? respond(saved) : missing()
      })
      .get(Api.routes.agent.draft.path, async (c) => {
        const draft = await app.agents.draft(c.req.param("agentID"), Middleware.actorOf(c))
        return draft ? Http.json(namedDraft(draft, await lookupNames())) : missing()
      })
      .get(Api.routes.agent.preview.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.agent.preview.query)
        if ("response" in query) return query.response
        const inputs = query.data.inputs === undefined ? undefined : jsonObject(query.data.inputs)
        if (query.data.inputs !== undefined && !inputs) return Http.error("bad_request", "inputs must be a JSON object")
        return app.agents
          .preview(c.req.param("agentID"), Middleware.actorOf(c), query.data.expectedDraftRevision, {
            ...(inputs ? { inputs } : {}),
            // The origin a run started the same way would carry.
            origin: { kind: Middleware.authMethodOf(c) === "cookie" ? "chat" : "api" },
            region: query.data.region,
            role: query.data.role,
          })
          .then(
            (found) => (found ? Http.json(found) : missing()),
            (cause) => {
              if (cause instanceof Engine.StaleDraftError)
                return Http.conflict([{ path: ["expectedDraftRevision"], message: cause.message }], undefined)
              throw cause
            },
          )
      })
      .put(Api.routes.agent.saveDraft.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.saveDraft.body)
        if ("response" in input) return input.response
        const saved = await app.agents.saveDraft(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? draftResult(saved, await lookupNames()) : missing()
      })
      .post(Api.routes.agent.publish.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.publish.body)
        if ("response" in input) return input.response
        const saved = await app.agents.publish(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? versionResult(saved) : missing()
      })
      .put(Api.routes.agent.promote.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.promote.body)
        if ("response" in input) return input.response
        const saved = await app.agents.promote(
          c.req.param("agentID"),
          c.req.param("label"),
          input.data,
          Middleware.actorOf(c),
        )
        return saved ? promotedResult(saved) : missing()
      })
      .get(Api.routes.agent.releasePolicy.path, async (c) => {
        const found = await app.agentReleases.policy(c.req.param("agentID"), Middleware.actorOf(c))
        return found ? Http.json(found) : missing()
      })
      .put(Api.routes.agent.setReleasePolicy.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.setReleasePolicy.body)
        if ("response" in input) return input.response
        const saved = await app.agentReleases.setPolicy(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!saved) return missing()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
      })
      .delete(Api.routes.agent.removeReleasePolicy.path, async (c) => {
        const removed = await app.agentReleases.setPolicy(c.req.param("agentID"), undefined, Middleware.actorOf(c))
        return removed ? Http.empty() : missing()
      })
      .post(Api.routes.agent.compareReleases.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.compareReleases.body)
        if ("response" in input) return input.response
        const report = await app.agentReleases.compare(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!report) return missing()
        return "errors" in report ? Http.invalid(report.errors) : Http.json(report, 201)
      })
      .get(Api.routes.agent.releaseReports.path, async (c) => {
        const reports = await app.agentReleases.reports(c.req.param("agentID"), Middleware.actorOf(c))
        return reports ? Http.json(reports) : missing()
      })
      .get(Api.routes.agent.releaseHistory.path, async (c) => {
        const history = await app.agentReleases.history(c.req.param("agentID"), Middleware.actorOf(c))
        return history ? Http.json(history) : missing()
      })
      .get(Api.routes.agent.versions.path, async (c) => {
        const versions = await app.agents.versions(c.req.param("agentID"), Middleware.actorOf(c))
        return versions ? Http.json(versions) : missing()
      })
      .get(Api.routes.agent.version.path, async (c) => {
        const version = Number(c.req.param("version"))
        if (!Number.isInteger(version) || version < 1)
          return Http.error("bad_request", "Version must be a positive integer")
        const found = await app.agents.version(c.req.param("agentID"), version, Middleware.actorOf(c))
        return found ? Http.json(found) : missing()
      })
      .get(Api.routes.agent.evidence.path, async (c) => {
        const version = Number(c.req.param("version"))
        if (!Number.isInteger(version) || version < 1)
          return Http.error("bad_request", "Version must be a positive integer")
        const agentID = c.req.param("agentID")
        const pack = await app.evidencePack(agentID, version, Middleware.actorOf(c))
        return pack
          ? Http.json(pack, 200, {
              "content-disposition": `attachment; filename="evidence-${pack.agent.id}-v${version}.json"`,
            })
          : missing()
      })
      .get(Api.routes.agent.diff.path, async (c) => {
        const from = Number(c.req.param("from"))
        const to = Number(c.req.param("to"))
        if (!Number.isInteger(from) || from < 1 || !Number.isInteger(to) || to < 1)
          return Http.error("bad_request", "Versions must be positive integers")
        const diff = await app.agents.diff(c.req.param("agentID"), from, to, Middleware.actorOf(c))
        return diff ? Http.json(diff) : missing()
      })
      .delete(Api.routes.agent.remove.path, async (c) => {
        const removed = await app.agents.remove(c.req.param("agentID"), Middleware.actorOf(c))
        if (removed === false) return missing()
        return removed === true ? Http.empty() : Http.invalid(removed.errors)
      })
      .get(Api.routes.agent.specs.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.agent.specs.query)
        if ("response" in query) return query.response
        const lookup = await lookupNames()
        return Http.json(
          app.agents.list(Middleware.actorOf(c), query.data.workspaceID).map((detail) => namedDetail(detail, lookup)),
        )
      })
      // Saved agent test cases and runs (registry v2 phase 4). `tests/run` is registered before `:testID`.
      .post(Api.routes.agentTest.generate.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTest.generate.body)
        if ("response" in input) return input.response
        const result = await app.agentTests.generate(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!result) return missing()
        return "errors" in result ? Http.invalid(result.errors) : Http.json(result)
      })
      .get(Api.routes.agentTest.list.path, async (c) => {
        const cases = await app.agentTests.list(c.req.param("agentID"), Middleware.actorOf(c))
        return cases ? Http.json(cases) : missing()
      })
      .post(Api.routes.agentTest.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTest.create.body)
        if ("response" in input) return input.response
        const saved = await app.agentTests.create(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!saved) return missing()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved, 201)
      })
      .post(Api.routes.agentTest.run.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTest.run.body)
        if ("response" in input) return input.response
        // Builder awaits the candidate run; the response is a finished (or error) record clients can also poll by id.
        const run = await app.agentTests.run(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        if (!run) return missingTest()
        return "errors" in run ? Http.invalid(run.errors) : Http.json(run, 201)
      })
      .get(Api.routes.agentTest.runs.path, async (c) => {
        const runs = await app.agentTests.runs(c.req.param("agentID"), c.req.param("testID"), Middleware.actorOf(c))
        return runs ? Http.json(runs) : missingTest()
      })
      .get(Api.routes.agentTest.get.path, async (c) => {
        const found = await app.agentTests.get(c.req.param("agentID"), c.req.param("testID"), Middleware.actorOf(c))
        return found ? Http.json(found) : missingTest()
      })
      .put(Api.routes.agentTest.update.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTest.update.body)
        if ("response" in input) return input.response
        const saved = await app.agentTests.update(
          c.req.param("agentID"),
          c.req.param("testID"),
          input.data,
          Middleware.actorOf(c),
        )
        if (!saved) return missingTest()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
      })
      .delete(Api.routes.agentTest.remove.path, async (c) => {
        const removed = await app.agentTests.remove(
          c.req.param("agentID"),
          c.req.param("testID"),
          Middleware.actorOf(c),
        )
        return removed ? Http.empty() : missingTest()
      })
      .get(Api.routes.agentTemplate.list.path, async (c) =>
        Http.json(await app.agentTemplates.list(Middleware.actorOf(c))),
      )
      .post(Api.routes.agentTemplate.create.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTemplate.create.body)
        if ("response" in input) return input.response
        const saved = await app.agentTemplates.create(input.data, Middleware.actorOf(c))
        if (!saved) return missing()
        return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.template, 201)
      })
      .delete(Api.routes.agentTemplate.remove.path, async (c) =>
        (await app.agentTemplates.remove(c.req.param("templateID"), Middleware.actorOf(c)))
          ? Http.empty()
          : Http.error("not_found", "No template with that ID"),
      )
      .post(Api.routes.agentTemplate.draft.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agentTemplate.draft.body)
        if ("response" in input) return input.response
        const actor = Middleware.actorOf(c)
        const prepared = await app.agentRecords.prepareCreate(input.data, actor)
        if ("errors" in prepared) return Http.invalid(prepared.errors)
        const saved = await app.agentTemplates.draft(c.req.param("templateID"), input.data, actor)
        if (!saved) return Http.error("not_found", "No template with that ID")
        if ("spec" in saved) await app.agentRecords.applyCreate(saved.spec.id, prepared.fields)
        return respond(saved, 201)
      })
      .get(Api.routes.agentTest.examples.path, async (c) => {
        const examples = await app.agentTests.examples(c.req.param("agentID"), Middleware.actorOf(c))
        return examples ? Http.json(examples) : missing()
      })
      .delete(Api.routes.agentTest.removeExample.path, async (c) => {
        const removed = await app.agentTests.removeExample(
          c.req.param("agentID"),
          c.req.param("exampleID"),
          Middleware.actorOf(c),
        )
        return removed ? Http.empty() : Http.error("not_found", "No shared example with that ID")
      })
      .get(Api.routes.agentTest.getRun.path, async (c) => {
        const found = await app.agentTests.getRun(c.req.param("agentID"), c.req.param("runID"), Middleware.actorOf(c))
        return found ? Http.json(found) : Http.error("not_found", "No test run with that ID")
      })
      .get(Api.routes.agent.export.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.agent.export.query)
        if ("response" in query) return query.response
        const exported = await app.agents.export(c.req.param("agentID"), query.data, Middleware.actorOf(c))
        if (!exported) return missing()
        if ("errors" in exported) return Http.invalid(exported.errors)
        return new Response(exported.content.slice().buffer, {
          headers: {
            "Content-Type": exported.contentType,
            "Content-Disposition": /^[\x20-\x7e]+$/.test(exported.filename)
              ? `attachment; filename="${exported.filename}"`
              : `attachment; filename="agent.yaml"; filename*=UTF-8''${encodeURIComponent(exported.filename)}`,
          },
        })
      })
      .post(Api.routes.agent.import.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.import.body)
        if ("response" in input) return input.response
        const manifest = input.data.manifest
        const actor = Middleware.actorOf(c)
        const existing =
          input.data.agentID !== undefined
            ? app.agents.get(input.data.agentID)
            : app.agents
                .list()
                .filter((entry) => !app.personalAgents.hidden(entry.spec.id, actor.id))
                .find((entry) => entry.spec.name.toLowerCase() === manifest.name.toLowerCase())
        const prepared =
          input.data.agentID !== undefined || existing
            ? undefined
            : await app.agentRecords.prepareCreate(input.data, actor)
        if (prepared && "errors" in prepared) return Http.invalid(prepared.errors)
        const { ownerID: _ownerID, backupOwnerID: _backupOwnerID, purpose: _purpose, ...importBody } = input.data
        const saved = await app.agents.import(importBody, actor)
        if (!saved) return missing()
        if (prepared && "fields" in prepared && "spec" in saved)
          await app.agentRecords.applyCreate(saved.spec.id, prepared.fields)
        return respond(saved, existing ? 200 : 201)
      })
      .put(Api.routes.agent.maintainers.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.maintainers.body)
        if ("response" in input) return input.response
        const saved = await app.agents.maintainers(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? agentDetailResult(saved, await lookupNames()) : missing()
      })
      .get(Api.routes.agent.changes.path, async (c) => {
        const query = Http.query(c.req.raw, Api.routes.agent.changes.query)
        if ("response" in query) return query.response
        const changes = await app.agents.changes(c.req.param("agentID"), query.data, Middleware.actorOf(c))
        return changes ? Http.json(changes) : missing()
      })
      .post(Api.routes.agent.openChange.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.openChange.body)
        if ("response" in input) return input.response
        const saved = await app.agents.openChange(c.req.param("agentID"), input.data, Middleware.actorOf(c))
        return saved ? agentSavedChange(saved, 201) : missing()
      })
      .get(Api.routes.agent.change.path, async (c) => {
        const change = await app.agents.change(c.req.param("agentID"), c.req.param("changeID"), Middleware.actorOf(c))
        return change ? Http.json(change) : missingAgentChange()
      })
      .put(Api.routes.agent.updateChange.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.updateChange.body)
        if ("response" in input) return input.response
        const saved = await app.agents.updateChange(
          c.req.param("agentID"),
          c.req.param("changeID"),
          input.data,
          Middleware.actorOf(c),
        )
        return saved ? agentSavedChange(saved) : missingAgentChange()
      })
      .post(Api.routes.agent.submitChange.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.submitChange.body)
        if ("response" in input) return input.response
        const saved = await app.agents.submitChange(
          c.req.param("agentID"),
          c.req.param("changeID"),
          input.data,
          Middleware.actorOf(c),
        )
        return saved ? agentSavedChange(saved) : missingAgentChange()
      })
      .post(Api.routes.agent.approveChange.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.approveChange.body)
        if ("response" in input) return input.response
        const saved = await app.agents.approveChange(
          c.req.param("agentID"),
          c.req.param("changeID"),
          input.data,
          Middleware.actorOf(c),
        )
        return saved ? agentSavedChange(saved) : missingAgentChange()
      })
      .post(Api.routes.agent.rejectChange.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.rejectChange.body)
        if ("response" in input) return input.response
        const saved = await app.agents.rejectChange(
          c.req.param("agentID"),
          c.req.param("changeID"),
          input.data,
          Middleware.actorOf(c),
        )
        return saved ? agentSavedChange(saved) : missingAgentChange()
      })
      .post(Api.routes.agent.rebaseChange.path, async (c) => {
        const input = await Http.body(c.req.raw, Api.routes.agent.rebaseChange.body)
        if ("response" in input) return input.response
        const saved = await app.agents.rebaseChange(
          c.req.param("agentID"),
          c.req.param("changeID"),
          input.data,
          Middleware.actorOf(c),
        )
        return saved ? agentSavedChange(saved) : missingAgentChange()
      })
  )
}

function missing() {
  return Http.error("not_found", "No agent with that ID")
}

function namedDetail<T extends { maintainers?: readonly { id: string; name: string }[] }>(
  detail: T,
  lookup: Map<string, string>,
): T {
  return detail.maintainers === undefined
    ? detail
    : {
        ...detail,
        maintainers: detail.maintainers.map((entry) => ({ ...entry, name: lookup.get(entry.id) ?? entry.name })),
      }
}

function namedDraft(draft: AgentSpec.Draft, lookup: Map<string, string>): AgentSpec.Draft {
  return namedDetail(draft, lookup)
}

function missingAgentChange() {
  return Http.error("not_found", "No change request with that ID")
}

function agentSavedChange(saved: Builder.SavedAgentChange, status = 200) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.change, status)
}

function agentDetailResult(saved: Builder.SavedAgentDetail, lookup: Map<string, string> = new Map()) {
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(namedDetail(saved.detail, lookup))
}

function missingTest() {
  return Http.error("not_found", "No test case with that ID")
}

async function createAgent(
  app: Builder.Info,
  input: AgentSpec.Input & AgentRecord.CreateFields,
  actor: Auth.Actor,
  draft: boolean,
) {
  const prepared = await app.agentRecords.prepareCreate(input, actor)
  if ("errors" in prepared) return Http.invalid(prepared.errors)
  const { ownerID: _ownerID, backupOwnerID: _backupOwnerID, purpose: _purpose, ...spec } = input
  const saved = draft ? await app.agents.createDraft(spec, actor) : await app.agents.create(spec, actor)
  if ("spec" in saved) await app.agentRecords.applyCreate(saved.spec.id, prepared.fields)
  return respond(saved, 201)
}

function recordResult(
  saved:
    | AgentRecord.Info
    | { errors: { path: (string | number)[]; message: string }[] }
    | { conflict: { fields: { path: (string | number)[]; message: string }[]; current: AgentRecord.Info | undefined } }
    | undefined,
) {
  if (!saved) return missing()
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  if ("errors" in saved) return Http.invalid(saved.errors)
  return Http.json(saved)
}

function respond(saved: Builder.Saved, status = 200) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.spec, status)
}

function draftResult(saved: Builder.SavedDraft, lookup: Map<string, string> = new Map()) {
  if ("conflict" in saved)
    return Http.conflict(
      saved.conflict.fields,
      saved.conflict.current ? namedDraft(saved.conflict.current, lookup) : undefined,
    )
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(namedDraft(saved.draft, lookup))
}

function versionResult(saved: Builder.PublishedAgent) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved.version)
}

function promotedResult(saved: Builder.PromotedAgent) {
  if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
  return "errors" in saved ? Http.invalid(saved.errors) : Http.json(saved)
}

function jsonObject(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text)
    return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
