export * as ToolboxClient from "./toolbox"

import type { z } from "zod"

import { Api } from "../api"
import type { Catalog } from "../catalog"
import type { ToolboxReview } from "../toolbox-review"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    catalog: {
      tools: async (query: Catalog.Query = {}) =>
        read(
          await send(Api.routes.catalog.tools, { query: ClientTransport.defined(query) }),
          Api.routes.catalog.tools.response,
        ),
      categories: async () => read(await send(Api.routes.catalog.categories), Api.routes.catalog.categories.response),
    },

    marketplace: {
      list: async () => read(await send(Api.routes.marketplace.list), Api.routes.marketplace.list.response),
      get: async (entryID: string) =>
        read(await send(Api.routes.marketplace.get, { params: { entryID } }), Api.routes.marketplace.get.response),
      add: async (entryID: string) =>
        read(await send(Api.routes.marketplace.add, { params: { entryID } }), Api.routes.marketplace.add.response),
      custom: async (input: z.input<typeof Api.routes.marketplace.custom.body>) =>
        read(await send(Api.routes.marketplace.custom, { body: input }), Api.routes.marketplace.custom.response),
    },

    toolbox: {
      list: async () => read(await send(Api.routes.toolbox.list), Api.routes.toolbox.list.response),
      create: async (input: z.input<typeof Api.routes.toolbox.create.body>) =>
        read(await send(Api.routes.toolbox.create, { body: input }), Api.routes.toolbox.create.response),
      get: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.get, { params: { toolboxID } }), Api.routes.toolbox.get.response),
      update: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.update.body>) =>
        read(
          await send(Api.routes.toolbox.update, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.update.response,
        ),
      remove: async (toolboxID: string) => void (await send(Api.routes.toolbox.remove, { params: { toolboxID } })),
      validate: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.validate, { params: { toolboxID } }), Api.routes.toolbox.validate.response),
      test: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.test.body>) =>
        read(
          await send(Api.routes.toolbox.test, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.test.response,
        ),
      testSource: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.testSource.body> = {}) =>
        read(
          await send(Api.routes.toolbox.testSource, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.testSource.response,
        ),
      sync: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.syncMcp.body> = {}) =>
        read(
          await send(Api.routes.toolbox.syncMcp, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.syncMcp.response,
        ),
      syncSource: async (toolboxID: string, sourceID: string, input: z.input<typeof Api.routes.toolbox.sync.body>) =>
        read(
          await send(Api.routes.toolbox.sync, { params: { toolboxID, sourceID }, body: input }),
          Api.routes.toolbox.sync.response,
        ),
      publish: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.publish.body> = {}) =>
        read(
          await send(Api.routes.toolbox.publish, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.publish.response,
        ),
      versions: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.versions, { params: { toolboxID } }), Api.routes.toolbox.versions.response),
      version: async (toolboxID: string, version: number) =>
        read(
          await send(Api.routes.toolbox.version, { params: { toolboxID, version: String(version) } }),
          Api.routes.toolbox.version.response,
        ),
      rollback: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.rollback.body>) =>
        read(
          await send(Api.routes.toolbox.rollback, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.rollback.response,
        ),
      import: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.import.body>) =>
        read(
          await send(Api.routes.toolbox.import, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.import.response,
        ),
      submit: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.submit.body>) =>
        read(
          await send(Api.routes.toolbox.submit, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.submit.response,
        ),
      reviews: async (toolboxID: string) =>
        read(await send(Api.routes.toolbox.reviews, { params: { toolboxID } }), Api.routes.toolbox.reviews.response),
      approve: async (toolboxID: string, reviewID: string, input: z.input<typeof Api.routes.toolbox.approve.body>) =>
        read(
          await send(Api.routes.toolbox.approve, { params: { toolboxID, reviewID }, body: input }),
          Api.routes.toolbox.approve.response,
        ),
      reject: async (toolboxID: string, reviewID: string, input: z.input<typeof Api.routes.toolbox.reject.body>) =>
        read(
          await send(Api.routes.toolbox.reject, { params: { toolboxID, reviewID }, body: input }),
          Api.routes.toolbox.reject.response,
        ),
      changes: async (toolboxID: string, query: ToolboxReview.ChangeListQuery = {}) =>
        read(
          await send(Api.routes.toolbox.changes, { params: { toolboxID }, query: ClientTransport.defined(query) }),
          Api.routes.toolbox.changes.response,
        ),
      openChange: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.openChange.body>) =>
        read(
          await send(Api.routes.toolbox.openChange, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.openChange.response,
        ),
      change: async (toolboxID: string, changeID: string) =>
        read(
          await send(Api.routes.toolbox.change, { params: { toolboxID, changeID } }),
          Api.routes.toolbox.change.response,
        ),
      updateChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.updateChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.updateChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.updateChange.response,
        ),
      runChecks: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.runChecks.body> = {},
      ) =>
        read(
          await send(Api.routes.toolbox.runChecks, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.runChecks.response,
        ),
      submitChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.submitChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.submitChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.submitChange.response,
        ),
      approveChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.approveChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.approveChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.approveChange.response,
        ),
      rejectChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.rejectChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.rejectChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.rejectChange.response,
        ),
      rebaseChange: async (
        toolboxID: string,
        changeID: string,
        input: z.input<typeof Api.routes.toolbox.rebaseChange.body>,
      ) =>
        read(
          await send(Api.routes.toolbox.rebaseChange, { params: { toolboxID, changeID }, body: input }),
          Api.routes.toolbox.rebaseChange.response,
        ),
      apps: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.apps.body>) =>
        read(
          await send(Api.routes.toolbox.apps, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.apps.response,
        ),
      appResource: async (toolboxID: string, hash: string) =>
        read(
          await send(Api.routes.toolbox.appResource, { params: { toolboxID, hash } }),
          Api.routes.toolbox.appResource.response,
        ),
      maintainers: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.maintainers.body>) =>
        read(
          await send(Api.routes.toolbox.maintainers, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.maintainers.response,
        ),
      fork: async (toolboxID: string, input: z.input<typeof Api.routes.toolbox.fork.body>) =>
        read(
          await send(Api.routes.toolbox.fork, { params: { toolboxID }, body: input }),
          Api.routes.toolbox.fork.response,
        ),
    },

    review: {
      queue: async (query: ToolboxReview.ListQuery = {}) =>
        read(
          await send(Api.routes.review.queue, { query: ClientTransport.defined(query) }),
          Api.routes.review.queue.response,
        ),
    },
  }
}
