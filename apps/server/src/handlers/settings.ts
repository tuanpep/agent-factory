import type { Builder } from "@xone/builder/builder"
import { Api } from "@xone/contracts/api"
import { Id } from "@xone/contracts/id"
import type { Settings } from "@xone/contracts/settings"
import { Hono } from "hono"

import { Middleware } from "../auth/middleware"
import { Http } from "../http"

export function settingsHandlers(app: Builder.Info, options: { holders: (name: string) => Promise<string[]> }) {
  /**
   * Pins each sign-in provider to one admin's client secret, so another admin's secret of the same name never takes
   * its place. A reference that did not change keeps its admin while that admin still has the secret.
   */
  const pin = async (providers: Settings.SsoProvider[], actorID: string) => {
    const previous = app.settings.current().sso.providers
    return Promise.all(
      providers.map(async (provider) => {
        const before = previous.find(
          (entry) => entry.id === provider.id && entry.clientSecretRef === provider.clientSecretRef,
        )?.clientSecretOwner
        const holders = await options.holders(provider.clientSecretRef)
        const wanted = provider.clientSecretOwner === actorID ? [actorID, before] : [before, actorID]
        const owner = wanted.find((id) => id !== undefined && holders.includes(id)) ?? holders[0]
        const { clientSecretOwner: _, ...rest } = provider
        return owner === undefined ? rest : { ...rest, clientSecretOwner: Id.User.parse(owner) }
      }),
    )
  }
  return new Hono()
    .get(Api.routes.settings.get.path, () => Http.json(app.settings.get()))
    .put(Api.routes.settings.update.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.settings.update.body)
      if ("response" in input) return input.response
      const actor = Middleware.actorOf(c)
      const sso = { ...input.data.sso, providers: await pin(input.data.sso.providers, actor.id) }
      const saved = await app.settings.update({ ...input.data, sso }, actor)
      if ("conflict" in saved) return Http.conflict(saved.conflict.fields, saved.conflict.current)
      return "errors" in saved
        ? Http.error("bad_request", saved.errors.map((error) => `${error.path.join(".")}: ${error.message}`).join("; "))
        : Http.json(saved)
    })
    .get(Api.routes.settings.preferences.path, async (c) =>
      Http.json(await app.preferences.get(Middleware.actorOf(c), c.req.query("workspaceID"))),
    )
    .patch(Api.routes.settings.updatePreferences.path, async (c) => {
      const input = await Http.body(c.req.raw, Api.routes.settings.updatePreferences.body)
      if ("response" in input) return input.response
      const saved = await app.preferences.update(input.data, Middleware.actorOf(c), c.req.query("workspaceID"))
      return "conflict" in saved ? Http.conflict(saved.conflict.fields, saved.conflict.current) : Http.json(saved)
    })
}
