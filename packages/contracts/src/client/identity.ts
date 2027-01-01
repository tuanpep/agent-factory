export * as IdentityClient from "./identity"

import type { z } from "zod"

import { Api } from "../api"
import { ClientTransport } from "./transport"

export function create({ send, read }: ClientTransport.Transport) {
  return {
    auth: {
      me: async () => read(await send(Api.routes.auth.me), Api.routes.auth.me.response),
      login: async (input: z.input<typeof Api.routes.auth.login.body>) =>
        read(await send(Api.routes.auth.login, { body: input }), Api.routes.auth.login.response),
      logout: async () => void (await send(Api.routes.auth.logout)),
      sessions: async () => read(await send(Api.routes.auth.sessions), Api.routes.auth.sessions.response),
      revokeSession: async (sessionID: string) =>
        void (await send(Api.routes.auth.revokeSession, { params: { sessionID } })),
      revokeOtherSessions: async () => void (await send(Api.routes.auth.revokeOtherSessions)),
      password: async (input: z.input<typeof Api.routes.auth.password.body>) =>
        read(await send(Api.routes.auth.password, { body: input }), Api.routes.auth.password.response),
      ssoProviders: async () => read(await send(Api.routes.auth.ssoProviders), Api.routes.auth.ssoProviders.response),
      ssoStart: async (input: z.input<typeof Api.routes.auth.ssoStart.body>) =>
        read(await send(Api.routes.auth.ssoStart, { body: input }), Api.routes.auth.ssoStart.response),
      identities: async () => read(await send(Api.routes.auth.identities), Api.routes.auth.identities.response),
      unlinkIdentity: async (provider: string, subject: string) =>
        void (await send(Api.routes.auth.unlinkIdentity, { body: { provider, subject } })),
      forgotPassword: async (input: z.input<typeof Api.routes.auth.forgotPassword.body>) =>
        read(await send(Api.routes.auth.forgotPassword, { body: input }), Api.routes.auth.forgotPassword.response),
      acceptInvite: async (input: z.input<typeof Api.routes.auth.acceptInvite.body>) =>
        read(await send(Api.routes.auth.acceptInvite, { body: input }), Api.routes.auth.acceptInvite.response),
      acceptReset: async (input: z.input<typeof Api.routes.auth.acceptReset.body>) =>
        read(await send(Api.routes.auth.acceptReset, { body: input }), Api.routes.auth.acceptReset.response),
    },

    token: {
      list: async () => read(await send(Api.routes.token.list), Api.routes.token.list.response),
      create: async (input: z.input<typeof Api.routes.token.create.body>) =>
        read(await send(Api.routes.token.create, { body: input }), Api.routes.token.create.response),
      revoke: async (tokenID: string) => void (await send(Api.routes.token.revoke, { params: { tokenID } })),
    },

    oauth: {
      request: async (input: z.input<typeof Api.routes.oauth.request.body>) =>
        read(await send(Api.routes.oauth.request, { body: input }), Api.routes.oauth.request.response),
      decide: async (requestID: string, input: z.input<typeof Api.routes.oauth.decide.body>) =>
        read(
          await send(Api.routes.oauth.decide, { params: { requestID }, body: input }),
          Api.routes.oauth.decide.response,
        ),
      grants: async (userID?: string) =>
        read(await send(Api.routes.oauth.grants, { query: { userID } }), Api.routes.oauth.grants.response),
      removeGrant: async (grantID: string) => void (await send(Api.routes.oauth.removeGrant, { params: { grantID } })),
    },

    oauthMetadata: {
      /** Answers 404 while an app cannot sign in to the MCP endpoint. */
      resource: async () =>
        read(await send(Api.routes.oauthMetadata.resource), Api.routes.oauthMetadata.resource.response),
    },

    directorySync: {
      status: async () => read(await send(Api.routes.directorySync.status), Api.routes.directorySync.status.response),
      createCredential: async () =>
        read(await send(Api.routes.directorySync.createCredential), Api.routes.directorySync.createCredential.response),
      revokeCredential: async () => void (await send(Api.routes.directorySync.revokeCredential)),
      mapGroup: async (groupID: string, input: z.input<typeof Api.routes.directorySync.mapGroup.body>) =>
        read(
          await send(Api.routes.directorySync.mapGroup, { params: { groupID }, body: input }),
          Api.routes.directorySync.mapGroup.response,
        ),
    },

    oauthClient: {
      list: async () => read(await send(Api.routes.oauthClient.list), Api.routes.oauthClient.list.response),
      create: async (input: z.input<typeof Api.routes.oauthClient.create.body>) =>
        read(await send(Api.routes.oauthClient.create, { body: input }), Api.routes.oauthClient.create.response),
      remove: async (clientID: string) => void (await send(Api.routes.oauthClient.remove, { params: { clientID } })),
    },

    user: {
      list: async () => read(await send(Api.routes.user.list), Api.routes.user.list.response),
      invite: async (input: z.input<typeof Api.routes.user.invite.body>) =>
        read(await send(Api.routes.user.invite, { body: input }), Api.routes.user.invite.response),
      update: async (userID: string, input: z.input<typeof Api.routes.user.update.body>) =>
        read(await send(Api.routes.user.update, { params: { userID }, body: input }), Api.routes.user.update.response),
      resetLink: async (userID: string) =>
        read(await send(Api.routes.user.resetLink, { params: { userID } }), Api.routes.user.resetLink.response),
      remove: async (userID: string) => void (await send(Api.routes.user.remove, { params: { userID } })),
      service: async (input: z.input<typeof Api.routes.user.service.body>) =>
        read(await send(Api.routes.user.service, { body: input }), Api.routes.user.service.response),
    },

    runAs: {
      list: async () => read(await send(Api.routes.runAs.list), Api.routes.runAs.list.response),
      grant: async (input: z.input<typeof Api.routes.runAs.grant.body>) =>
        read(await send(Api.routes.runAs.grant, { body: input }), Api.routes.runAs.grant.response),
      revoke: async (granteeID: string) => void (await send(Api.routes.runAs.revoke, { params: { granteeID } })),
    },

    keyring: {
      status: async () => read(await send(Api.routes.keyring.status), Api.routes.keyring.status.response),
      rewrap: async (input: z.input<typeof Api.routes.keyring.rewrap.body> = {}) =>
        read(await send(Api.routes.keyring.rewrap, { body: input }), Api.routes.keyring.rewrap.response),
    },

    secret: {
      list: async () => read(await send(Api.routes.secret.list), Api.routes.secret.list.response),
      put: async (name: string, input: z.input<typeof Api.routes.secret.put.body>) =>
        read(await send(Api.routes.secret.put, { params: { name }, body: input }), Api.routes.secret.put.response),
      remove: async (name: string) => void (await send(Api.routes.secret.remove, { params: { name } })),
    },
  }
}
