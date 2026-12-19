export * as Transport from "./transport"

import { Api } from "@xone/contracts/api"
import { Client } from "@xone/contracts/client"
import { ErrorBody } from "@xone/contracts/error"
import { Toolbox } from "@xone/contracts/toolbox"
import { ToolboxManifest } from "@xone/contracts/toolbox-manifest"

import type { Connection } from "./connection"

export interface ImportInput {
  manifest: unknown
  toolboxID?: string
  expectedDraftVersion?: number
}

/**
 * Import a manifest as a draft. The typed `Client` has no manifest methods yet, so this follows the route table
 * in `@xone/contracts/api` directly and uses the same bearer token and error shape.
 */
export async function importManifest(connection: Connection.Options, input: ImportInput) {
  const route = Api.routes.toolbox.importManifest
  const response = await fetch(connection.baseUrl + route.path, {
    method: route.method,
    headers: headers(connection.token, { "Content-Type": "application/json" }),
    body: JSON.stringify(input),
  })
  if (!response.ok) throw await failure(response)
  return { detail: Toolbox.Detail.parse(await response.json()), created: response.status === 201 }
}

/** Export a toolbox manifest from the head draft, or from a specific version when named. */
export async function exportManifest(
  connection: Connection.Options,
  toolboxID: string,
  query: { version?: string } = {},
): Promise<ToolboxManifest.Info> {
  const route = Api.routes.toolbox.export
  const url = new URL(connection.baseUrl + Api.path(route.path, { toolboxID }))
  if (query.version !== undefined) url.searchParams.set("version", query.version)
  const response = await fetch(url, {
    method: route.method,
    headers: headers(connection.token, { Accept: "application/json" }),
  })
  if (!response.ok) throw await failure(response)
  return ToolboxManifest.Info.parse(await response.json())
}

function headers(token: string, extra: Record<string, string>) {
  return { Authorization: `Bearer ${token}`, Accept: "application/json", ...extra }
}

async function failure(response: Response) {
  const body = ErrorBody.Info.safeParse(await response.json().catch(() => undefined))
  return new Client.Error(
    response.status,
    body.success ? body.data.error.message : `${response.status} ${response.statusText}`,
    body.success ? body.data.error.fields : undefined,
    body.success ? body.data.error.current : undefined,
  )
}
