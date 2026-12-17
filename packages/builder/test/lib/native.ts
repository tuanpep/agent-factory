import type { Auth } from "@xone/contracts/auth"
import { Toolbox } from "@xone/contracts/toolbox"

import type { Builder } from "../../src/builder"

export const adminActor: Auth.Actor = {
  id: "usr_00000000-0000-7000-8000-000000000001",
  email: "admin@test.local",
  name: "Admin",
  role: "admin",
}

export interface NativeSpecInput {
  name: string
  tools: readonly Toolbox.NativeTool[]
  prefix?: string
  category?: string
  description?: string
  allowHosts?: string[]
  sourceID?: string
  sourceName?: string
}

/** A canonical native toolbox draft input. */
export function nativeInput(input: NativeSpecInput): Toolbox.Input {
  return Toolbox.Input.parse({
    name: input.name,
    ...(input.description === undefined ? {} : { description: input.description }),
    ...(input.category === undefined ? {} : { category: input.category }),
    prefix: input.prefix ?? input.name,
    enabled: true,
    sources: [
      {
        type: "native",
        ...(input.sourceID === undefined ? {} : { id: input.sourceID }),
        ...(input.sourceName === undefined ? {} : { name: input.sourceName }),
        tools: [...input.tools],
        ...(input.allowHosts === undefined ? {} : { allowHosts: input.allowHosts }),
      },
    ],
  })
}

/** Creates and publishes a native toolbox as admin. Publishing a new draft produces version 2. */
export async function publishNative(
  builder: Builder.Info,
  input: NativeSpecInput | Toolbox.Input,
): Promise<{ id: string; version: number; detail: Toolbox.Detail }> {
  const parsed = "sources" in input ? Toolbox.Input.parse(input) : nativeInput(input)
  const created = await builder.toolboxes.create(parsed, adminActor)
  if (!("detail" in created)) throw new Error(JSON.stringify(created))
  const published = await builder.toolboxes.publish(created.detail.id, {}, adminActor)
  if (!published || !("detail" in published)) throw new Error(JSON.stringify(published))
  if (published.detail.publishedVersion === null) throw new Error("The toolbox was not published")
  return { id: created.detail.id, version: published.detail.publishedVersion, detail: published.detail }
}
