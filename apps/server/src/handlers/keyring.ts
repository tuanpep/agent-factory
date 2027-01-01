import type { AuditStore } from "@xone/builder/audit-store"
import type { Builder } from "@xone/builder/builder"
import { Rewrap } from "@xone/builder/rewrap"
import type { SecretBox } from "@xone/builder/secret-box"
import { Api } from "@xone/contracts/api"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function keyringHandlers(
  app: Builder.Info,
  options: { stores: Rewrap.Stores; box?: SecretBox.Box; audit: AuditStore.Store },
) {
  const { stores, box, audit } = options
  const missing = () => Http.error("bad_request", "Secret storage is not configured: the server needs a secret keyring")
  return new Hono()
    .get(Api.routes.keyring.status.path, async () => (box ? Http.json(await Rewrap.status(stores, box)) : missing()))
    .post(Api.routes.keyring.rewrap.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.keyring.rewrap.body)
      if ("response" in input) return input.response
      if (!box) return missing()
      const result = await Rewrap.run(stores, box, input.data)
      await app.secrets.reload()
      await audit.appendConfig({
        type: "config.keyring.rewrapped",
        actor: Middleware.actorOf(c).id,
        target: box.keyID,
        version: result.rewrapped,
        hash: null,
      })
      return Http.json(result)
    })
}
