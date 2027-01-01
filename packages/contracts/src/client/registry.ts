export * as RegistryClient from "./registry"

import type { z } from "zod"

import type { AgentPlugin } from "../agent-plugin"
import { Api } from "../api"
import type { Registry } from "../registry"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    registry: {
      list: async (query: Registry.ListQuery = {}) =>
        read(
          await send(Api.routes.registry.list, { query: ClientTransport.defined(query) }),
          Api.routes.registry.list.response,
        ),
      /** Fields left out take the item's defaults. */
      items: async () => read(await send(Api.routes.registry.items), Api.routes.registry.items.response),
      create: async (input: z.input<typeof Registry.Input>) =>
        read(await send(Api.routes.registry.create, { body: input }), Api.routes.registry.create.response),
      get: async (itemID: string) =>
        read(await send(Api.routes.registry.get, { params: { itemID } }), Api.routes.registry.get.response),
      update: async (itemID: string, input: z.input<typeof Api.routes.registry.update.body>) =>
        read(
          await send(Api.routes.registry.update, { params: { itemID }, body: input }),
          Api.routes.registry.update.response,
        ),
      publish: async (itemID: string, input: z.input<typeof Api.routes.registry.publish.body> = {}) =>
        read(
          await send(Api.routes.registry.publish, { params: { itemID }, body: input }),
          Api.routes.registry.publish.response,
        ),
      deprecate: async (
        itemID: string,
        version: number,
        input: z.input<typeof Api.routes.registry.deprecate.body> = {},
      ) =>
        read(
          await send(Api.routes.registry.deprecate, { params: { itemID, version: String(version) }, body: input }),
          Api.routes.registry.deprecate.response,
        ),
      checks: async (itemID: string) =>
        read(await send(Api.routes.registry.checks, { params: { itemID } }), Api.routes.registry.checks.response),
      promote: async (itemID: string, label: string, input: z.input<typeof Api.routes.registry.promote.body>) =>
        read(
          await send(Api.routes.registry.promote, { params: { itemID, label }, body: input }),
          Api.routes.registry.promote.response,
        ),
      getLabelGate: async (itemID: string, label: string) =>
        read(
          await send(Api.routes.registry.getLabelGate, { params: { itemID, label } }),
          Api.routes.registry.getLabelGate.response,
        ),
      labelGate: async (itemID: string, label: string, input: z.input<typeof Api.routes.registry.labelGate.body>) =>
        read(
          await send(Api.routes.registry.labelGate, { params: { itemID, label }, body: input }),
          Api.routes.registry.labelGate.response,
        ),
      maintainers: async (itemID: string, input: z.input<typeof Api.routes.registry.maintainers.body>) =>
        read(
          await send(Api.routes.registry.maintainers, { params: { itemID }, body: input }),
          Api.routes.registry.maintainers.response,
        ),
      changes: async (itemID: string, query: z.input<typeof Api.routes.registry.changes.query> = {}) =>
        read(
          await send(Api.routes.registry.changes, { params: { itemID }, query: ClientTransport.defined(query) }),
          Api.routes.registry.changes.response,
        ),
      openChange: async (itemID: string, input: z.input<typeof Api.routes.registry.openChange.body>) =>
        read(
          await send(Api.routes.registry.openChange, { params: { itemID }, body: input }),
          Api.routes.registry.openChange.response,
        ),
      change: async (itemID: string, changeID: string) =>
        read(
          await send(Api.routes.registry.change, { params: { itemID, changeID } }),
          Api.routes.registry.change.response,
        ),
      updateChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.updateChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.updateChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.updateChange.response,
        ),
      submitChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.submitChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.submitChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.submitChange.response,
        ),
      approveChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.approveChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.approveChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.approveChange.response,
        ),
      rejectChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.rejectChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.rejectChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.rejectChange.response,
        ),
      rebaseChange: async (
        itemID: string,
        changeID: string,
        input: z.input<typeof Api.routes.registry.rebaseChange.body>,
      ) =>
        read(
          await send(Api.routes.registry.rebaseChange, { params: { itemID, changeID }, body: input }),
          Api.routes.registry.rebaseChange.response,
        ),
      remove: async (itemID: string) => void (await send(Api.routes.registry.remove, { params: { itemID } })),
      versions: async (itemID: string) =>
        read(await send(Api.routes.registry.versions, { params: { itemID } }), Api.routes.registry.versions.response),
      version: async (itemID: string, version: number) =>
        read(
          await send(Api.routes.registry.version, { params: { itemID, version: String(version) } }),
          Api.routes.registry.version.response,
        ),
      diff: async (itemID: string, from: number, to: number) =>
        read(
          await send(Api.routes.registry.diff, { params: { itemID, from: String(from), to: String(to) } }),
          Api.routes.registry.diff.response,
        ),
      usage: async (itemID: string) =>
        read(await send(Api.routes.registry.usage, { params: { itemID } }), Api.routes.registry.usage.response),
      testGuardrail: async (itemID: string, input: z.input<typeof Api.routes.registry.testGuardrail.body>) =>
        read(
          await send(Api.routes.registry.testGuardrail, { params: { itemID }, body: input }),
          Api.routes.registry.testGuardrail.response,
        ),
      categories: async () => read(await send(Api.routes.registry.categories), Api.routes.registry.categories.response),
      /** Attaches a file to a skill. `name` keeps the extension, which decides how its text is read. */
      upload: async (itemID: string, file: Blob, name: string) =>
        read(
          await send(Api.routes.registry.upload, { params: { itemID }, file, fileName: name }),
          Api.routes.registry.upload.response,
        ),
      download: async (itemID: string, fileID: string) =>
        (await send(Api.routes.registry.download, { params: { itemID, fileID } })).blob(),
      fileText: async (itemID: string, fileID: string) =>
        read(
          await send(Api.routes.registry.fileText, { params: { itemID, fileID } }),
          Api.routes.registry.fileText.response,
        ),
      removeFile: async (itemID: string, fileID: string) =>
        void (await send(Api.routes.registry.removeFile, { params: { itemID, fileID } })),
      /** Exports the draft, or one published version, as its encoded manifest file (Markdown, YAML or skill zip). */
      export: async (itemID: string, query: z.output<typeof Api.routes.registry.export.query> = {}) =>
        ClientTransport.exported(
          await send(Api.routes.registry.export, { params: { itemID }, query: ClientTransport.definedNumbers(query) }),
        ),
      /** Imports a manifest as a draft; `created` is true when it created a new item, false when it updated one. */
      import: async (input: z.input<typeof Api.routes.registry.import.body>) => {
        const response = await send(Api.routes.registry.import, { body: input })
        return {
          item: await read(response, Api.routes.registry.import.response),
          created: response.status === 201,
        }
      },
    },
    plugin: {
      preview: async (input: AgentPlugin.Upload) =>
        read(await send(Api.routes.plugin.preview, { body: input }), Api.routes.plugin.preview.response),
      apply: async (input: AgentPlugin.ApplyInput) =>
        read(await send(Api.routes.plugin.apply, { body: input }), Api.routes.plugin.apply.response),
      export: async (input: Omit<AgentPlugin.ExportQuery, "items"> & { items: { id: string; version?: number }[] }) =>
        read(
          await send(Api.routes.plugin.export, {
            query: {
              ...ClientTransport.defined({ version: input.version, description: input.description }),
              name: input.name,
              items: input.items.map((item) => (item.version ? `${item.id}@${item.version}` : item.id)).join(","),
            },
          }),
          Api.routes.plugin.export.response,
        ),
    },
  }
}
