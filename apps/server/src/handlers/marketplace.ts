import type { Builder } from "@xone/builder/builder"
import type { IdentityStore } from "@xone/builder/identity-store"
import { Api } from "@xone/contracts/api"
import type { Toolbox } from "@xone/contracts/toolbox"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function marketplaceHandlers(app: Builder.Info, identity: IdentityStore.Store) {
  const names = async () => new Map((await identity.listUsers()).map((account) => [account.id, account.name]))

  async function added(saved: Builder.SavedMarketplace, status: number) {
    if ("errors" in saved) return Http.invalid(saved.errors)
    if ("conflict" in saved) return Http.conflict(saved.conflict.fields, named(saved.conflict.current, await names()))
    return Http.json(
      { created: saved.created, toolbox: named(saved.detail, await names()) },
      saved.created ? status : 200,
    )
  }

  return new Hono()
    .get(Api.routes.marketplace.list.path, (c) => Http.json(app.marketplace.list()))
    .post(Api.routes.marketplace.custom.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.marketplace.custom.body)
      if ("response" in input) return input.response
      return added(await app.marketplace.custom(input.data, Middleware.actorOf(c)), 201)
    })
    .get(Api.routes.marketplace.get.path, (c) => {
      const found = app.marketplace.get(c.req.param("entryID"))
      return found ? Http.json(found) : Http.error("not_found", "No marketplace entry with that ID", 404)
    })
    .post(Api.routes.marketplace.add.path, async (c) => {
      const saved = await app.marketplace.add(c.req.param("entryID"), Middleware.actorOf(c))
      if (!saved) return Http.error("not_found", "No marketplace entry with that ID", 404)
      return added(saved, 201)
    })
}

function named<T extends { ownerID: string | null; maintainers?: readonly Toolbox.Maintainer[] }>(
  item: T,
  names: Map<string, string>,
) {
  const maintainers = item.maintainers?.map((entry) => ({ ...entry, name: names.get(entry.id) ?? entry.name }))
  return {
    ...item,
    ownerName: item.ownerID === null ? null : (names.get(item.ownerID) ?? null),
    ...(maintainers === undefined ? {} : { maintainers }),
  }
}
