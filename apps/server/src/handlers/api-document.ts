import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Http } from "../http"
import { PublicApi } from "../public-api"

/** The server address is the configured public origin or relative, never one taken from the request. */
export function apiDocumentHandlers(publicOrigin: string | undefined) {
  return new Hono().get(Api.routes.apiDocument.get.path, () => Http.json(PublicApi.document({ server: publicOrigin })))
}
