export * as AgentClient from "./agent"

import type { z } from "zod"

import { Api } from "../api"
import type { Score } from "../score"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    agent: {
      list: async (query: z.input<typeof Api.routes.agent.list.query> = {}) =>
        read(await send(Api.routes.agent.list, { query }), Api.routes.agent.list.response),
      directory: async (query: z.input<typeof Api.routes.agent.directory.query> = {}) =>
        read(await send(Api.routes.agent.directory, { query }), Api.routes.agent.directory.response),
      requestAccess: async (agentID: string, input: z.input<typeof Api.routes.agent.requestAccess.body>) =>
        read(
          await send(Api.routes.agent.requestAccess, { params: { agentID }, body: input }),
          Api.routes.agent.requestAccess.response,
        ),
      accessRequests: async () =>
        read(await send(Api.routes.agent.accessRequests), Api.routes.agent.accessRequests.response),
      /** Fields left out take the spec's defaults. */
      create: async (input: z.input<typeof Api.routes.agent.create.body>) =>
        read(await send(Api.routes.agent.create, { body: input }), Api.routes.agent.create.response),
      get: async (agentID: string) =>
        read(await send(Api.routes.agent.get, { params: { agentID } }), Api.routes.agent.get.response),
      update: async (agentID: string, input: z.input<typeof Api.routes.agent.update.body>) =>
        read(
          await send(Api.routes.agent.update, { params: { agentID }, body: input }),
          Api.routes.agent.update.response,
        ),
      /** A proposal to review; it saves nothing. */
      suggest: async (input: z.input<typeof Api.routes.agent.suggest.body>) =>
        read(await send(Api.routes.agent.suggest, { body: input }), Api.routes.agent.suggest.response),
      /** Creates the agent without publishing a version. */
      createDraft: async (input: z.input<typeof Api.routes.agent.createDraft.body>) =>
        read(await send(Api.routes.agent.createDraft, { body: input }), Api.routes.agent.createDraft.response),
      draft: async (agentID: string) =>
        read(await send(Api.routes.agent.draft, { params: { agentID } }), Api.routes.agent.draft.response),
      /** What a run of the saved draft would use. Read only: it starts nothing. */
      preview: async (agentID: string, query: z.input<typeof Api.routes.agent.preview.query> = {}) =>
        read(
          await send(Api.routes.agent.preview, {
            params: { agentID },
            query: { ...query },
          }),
          Api.routes.agent.preview.response,
        ),
      saveDraft: async (agentID: string, input: z.input<typeof Api.routes.agent.saveDraft.body>) =>
        read(
          await send(Api.routes.agent.saveDraft, { params: { agentID }, body: input }),
          Api.routes.agent.saveDraft.response,
        ),
      publish: async (agentID: string, input: z.input<typeof Api.routes.agent.publish.body> = {}) =>
        read(
          await send(Api.routes.agent.publish, { params: { agentID }, body: input }),
          Api.routes.agent.publish.response,
        ),
      promote: async (agentID: string, label: string, input: z.input<typeof Api.routes.agent.promote.body>) =>
        read(
          await send(Api.routes.agent.promote, { params: { agentID, label }, body: input }),
          Api.routes.agent.promote.response,
        ),
      maintainers: async (agentID: string, input: z.input<typeof Api.routes.agent.maintainers.body>) =>
        read(
          await send(Api.routes.agent.maintainers, { params: { agentID }, body: input }),
          Api.routes.agent.maintainers.response,
        ),
      changes: async (agentID: string, query: z.input<typeof Api.routes.agent.changes.query> = {}) =>
        read(
          await send(Api.routes.agent.changes, { params: { agentID }, query: ClientTransport.defined(query) }),
          Api.routes.agent.changes.response,
        ),
      openChange: async (agentID: string, input: z.input<typeof Api.routes.agent.openChange.body>) =>
        read(
          await send(Api.routes.agent.openChange, { params: { agentID }, body: input }),
          Api.routes.agent.openChange.response,
        ),
      change: async (agentID: string, changeID: string) =>
        read(await send(Api.routes.agent.change, { params: { agentID, changeID } }), Api.routes.agent.change.response),
      updateChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.updateChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.updateChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.updateChange.response,
        ),
      submitChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.submitChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.submitChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.submitChange.response,
        ),
      approveChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.approveChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.approveChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.approveChange.response,
        ),
      rejectChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.rejectChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.rejectChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.rejectChange.response,
        ),
      rebaseChange: async (
        agentID: string,
        changeID: string,
        input: z.input<typeof Api.routes.agent.rebaseChange.body>,
      ) =>
        read(
          await send(Api.routes.agent.rebaseChange, { params: { agentID, changeID }, body: input }),
          Api.routes.agent.rebaseChange.response,
        ),
      remove: async (agentID: string) => void (await send(Api.routes.agent.remove, { params: { agentID } })),
      personalRights: async () =>
        read(await send(Api.routes.agent.personalRights), Api.routes.agent.personalRights.response),
      personalDefinition: async (agentID: string) =>
        read(
          await send(Api.routes.agent.personalDefinition, { params: { agentID } }),
          Api.routes.agent.personalDefinition.response,
        ),
      specs: async (query: { workspaceID?: string } = {}) =>
        read(await send(Api.routes.agent.specs, { query }), Api.routes.agent.specs.response),
      scores: async (agentID: string) =>
        read(await send(Api.routes.agent.scores, { params: { agentID } }), Api.routes.agent.scores.response),
      scoreRuns: async (agentID: string, input: Score.RunsInput) =>
        read(
          await send(Api.routes.agent.scoreRuns, { params: { agentID }, body: input }),
          Api.routes.agent.scoreRuns.response,
        ),
      scoreLabels: async (agentID: string) =>
        read(await send(Api.routes.agent.scoreLabels, { params: { agentID } }), Api.routes.agent.scoreLabels.response),
      releasePolicy: async (agentID: string) =>
        read(
          await send(Api.routes.agent.releasePolicy, { params: { agentID } }),
          Api.routes.agent.releasePolicy.response,
        ),
      setReleasePolicy: async (agentID: string, input: z.input<typeof Api.routes.agent.setReleasePolicy.body>) =>
        read(
          await send(Api.routes.agent.setReleasePolicy, { params: { agentID }, body: input }),
          Api.routes.agent.setReleasePolicy.response,
        ),
      removeReleasePolicy: async (agentID: string) =>
        void (await send(Api.routes.agent.removeReleasePolicy, { params: { agentID } })),
      compareReleases: async (agentID: string, input: z.input<typeof Api.routes.agent.compareReleases.body>) =>
        read(
          await send(Api.routes.agent.compareReleases, { params: { agentID }, body: input }),
          Api.routes.agent.compareReleases.response,
        ),
      releaseReports: async (agentID: string) =>
        read(
          await send(Api.routes.agent.releaseReports, { params: { agentID } }),
          Api.routes.agent.releaseReports.response,
        ),
      releaseHistory: async (agentID: string) =>
        read(
          await send(Api.routes.agent.releaseHistory, { params: { agentID } }),
          Api.routes.agent.releaseHistory.response,
        ),
      evaluations: async (agentID: string) =>
        read(await send(Api.routes.agent.evaluations, { params: { agentID } }), Api.routes.agent.evaluations.response),
      versions: async (agentID: string) =>
        read(await send(Api.routes.agent.versions, { params: { agentID } }), Api.routes.agent.versions.response),
      version: async (agentID: string, version: number) =>
        read(
          await send(Api.routes.agent.version, { params: { agentID, version: String(version) } }),
          Api.routes.agent.version.response,
        ),
      evidence: async (agentID: string, version: number) =>
        read(
          await send(Api.routes.agent.evidence, { params: { agentID, version: String(version) } }),
          Api.routes.agent.evidence.response,
        ),
      diff: async (agentID: string, from: number, to: number) =>
        read(
          await send(Api.routes.agent.diff, { params: { agentID, from: String(from), to: String(to) } }),
          Api.routes.agent.diff.response,
        ),
      /** Exports the draft, or one published version, as its encoded YAML manifest file. */
      export: async (agentID: string, query: z.output<typeof Api.routes.agent.export.query> = {}) =>
        ClientTransport.exported(
          await send(Api.routes.agent.export, { params: { agentID }, query: ClientTransport.definedNumbers(query) }),
        ),
      /** Imports a manifest as a draft; `created` is true when it created a new agent, false when it updated one. */
      import: async (input: z.input<typeof Api.routes.agent.import.body>) => {
        const response = await send(Api.routes.agent.import, { body: input })
        return {
          spec: await read(response, Api.routes.agent.import.response),
          created: response.status === 201,
        }
      },
      record: async (agentID: string) =>
        read(await send(Api.routes.agent.record, { params: { agentID } }), Api.routes.agent.record.response),
      updateRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.updateRecord.body>) =>
        read(
          await send(Api.routes.agent.updateRecord, { params: { agentID }, body: input }),
          Api.routes.agent.updateRecord.response,
        ),
      actsAsRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.actsAsRecord.body>) =>
        read(
          await send(Api.routes.agent.actsAsRecord, { params: { agentID }, body: input }),
          Api.routes.agent.actsAsRecord.response,
        ),
      tierRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.tierRecord.body>) =>
        read(
          await send(Api.routes.agent.tierRecord, { params: { agentID }, body: input }),
          Api.routes.agent.tierRecord.response,
        ),
      tierObserve: async () => read(await send(Api.routes.agent.tierObserve), Api.routes.agent.tierObserve.response),
      releaseObserve: async () =>
        read(await send(Api.routes.agent.releaseObserve), Api.routes.agent.releaseObserve.response),
      confirmRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.confirmRecord.body>) =>
        read(
          await send(Api.routes.agent.confirmRecord, { params: { agentID }, body: input }),
          Api.routes.agent.confirmRecord.response,
        ),
      grants: async (agentID: string) =>
        read(await send(Api.routes.agent.grants, { params: { agentID } }), Api.routes.agent.grants.response),
      grant: async (agentID: string, input: z.input<typeof Api.routes.agent.grant.body>) =>
        read(await send(Api.routes.agent.grant, { params: { agentID }, body: input }), Api.routes.agent.grant.response),
      revokeGrant: async (agentID: string, grantID: string) =>
        void (await send(Api.routes.agent.revokeGrant, { params: { agentID, grantID } })),
      registry: async () => read(await send(Api.routes.agent.registry), Api.routes.agent.registry.response),
      exposureRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.exposureRecord.body>) =>
        read(
          await send(Api.routes.agent.exposureRecord, { params: { agentID }, body: input }),
          Api.routes.agent.exposureRecord.response,
        ),
      records: async () => read(await send(Api.routes.agent.records), Api.routes.agent.records.response),
      recordPeople: async () => read(await send(Api.routes.agent.recordPeople), Api.routes.agent.recordPeople.response),
      pauseRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.pauseRecord.body>) =>
        read(
          await send(Api.routes.agent.pauseRecord, { params: { agentID }, body: input }),
          Api.routes.agent.pauseRecord.response,
        ),
      resumeRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.resumeRecord.body>) =>
        read(
          await send(Api.routes.agent.resumeRecord, { params: { agentID }, body: input }),
          Api.routes.agent.resumeRecord.response,
        ),
      suspendRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.suspendRecord.body>) =>
        read(
          await send(Api.routes.agent.suspendRecord, { params: { agentID }, body: input }),
          Api.routes.agent.suspendRecord.response,
        ),
      liftRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.liftRecord.body>) =>
        read(
          await send(Api.routes.agent.liftRecord, { params: { agentID }, body: input }),
          Api.routes.agent.liftRecord.response,
        ),
      handOverRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.handOverRecord.body>) =>
        read(
          await send(Api.routes.agent.handOverRecord, { params: { agentID }, body: input }),
          Api.routes.agent.handOverRecord.response,
        ),
      shutdownRecord: async (agentID: string, input: z.input<typeof Api.routes.agent.shutdownRecord.body>) =>
        read(
          await send(Api.routes.agent.shutdownRecord, { params: { agentID }, body: input }),
          Api.routes.agent.shutdownRecord.response,
        ),
    },

    agentTemplate: {
      list: async () => read(await send(Api.routes.agentTemplate.list), Api.routes.agentTemplate.list.response),
      create: async (input: z.input<typeof Api.routes.agentTemplate.create.body>) =>
        read(await send(Api.routes.agentTemplate.create, { body: input }), Api.routes.agentTemplate.create.response),
      remove: async (templateID: string) =>
        void (await send(Api.routes.agentTemplate.remove, { params: { templateID } })),
      draft: async (templateID: string, input: z.input<typeof Api.routes.agentTemplate.draft.body>) =>
        read(
          await send(Api.routes.agentTemplate.draft, { params: { templateID }, body: input }),
          Api.routes.agentTemplate.draft.response,
        ),
    },

    agentTest: {
      examples: async (agentID: string) =>
        read(
          await send(Api.routes.agentTest.examples, { params: { agentID } }),
          Api.routes.agentTest.examples.response,
        ),
      removeExample: async (agentID: string, exampleID: string) =>
        void (await send(Api.routes.agentTest.removeExample, { params: { agentID, exampleID } })),
      generate: async (agentID: string, input: z.input<typeof Api.routes.agentTest.generate.body>) =>
        read(
          await send(Api.routes.agentTest.generate, { params: { agentID }, body: input }),
          Api.routes.agentTest.generate.response,
        ),
      list: async (agentID: string) =>
        read(await send(Api.routes.agentTest.list, { params: { agentID } }), Api.routes.agentTest.list.response),
      create: async (agentID: string, input: z.input<typeof Api.routes.agentTest.create.body>) =>
        read(
          await send(Api.routes.agentTest.create, { params: { agentID }, body: input }),
          Api.routes.agentTest.create.response,
        ),
      get: async (agentID: string, testID: string) =>
        read(await send(Api.routes.agentTest.get, { params: { agentID, testID } }), Api.routes.agentTest.get.response),
      update: async (agentID: string, testID: string, input: z.input<typeof Api.routes.agentTest.update.body>) =>
        read(
          await send(Api.routes.agentTest.update, { params: { agentID, testID }, body: input }),
          Api.routes.agentTest.update.response,
        ),
      remove: async (agentID: string, testID: string) =>
        void (await send(Api.routes.agentTest.remove, { params: { agentID, testID } })),
      run: async (agentID: string, input: z.input<typeof Api.routes.agentTest.run.body>) =>
        read(
          await send(Api.routes.agentTest.run, { params: { agentID }, body: input }),
          Api.routes.agentTest.run.response,
        ),
      runs: async (agentID: string, testID: string) =>
        read(
          await send(Api.routes.agentTest.runs, { params: { agentID, testID } }),
          Api.routes.agentTest.runs.response,
        ),
      getRun: async (agentID: string, runID: string) =>
        read(
          await send(Api.routes.agentTest.getRun, { params: { agentID, runID } }),
          Api.routes.agentTest.getRun.response,
        ),
    },
  }
}
