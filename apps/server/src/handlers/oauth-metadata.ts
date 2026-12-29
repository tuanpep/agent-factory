import { Api } from "@xone/contracts/api"
import type { OAuthMetadata } from "@xone/contracts/oauth-metadata"
import type { Settings } from "@xone/contracts/settings"
import { Hono } from "hono"

import { OAuth } from "../auth/oauth"
import { Http } from "../http"

/**
 * The documents an MCP client finds the sign-in server with (design: docs/proposals/mcp-sign-in.md). Every address comes
 * from `XONE_PUBLIC_ORIGIN`, never from the request. Both answer 404 while signing in is off.
 */
export function oauthMetadataHandlers(options: { resource: string | undefined; settings: () => Settings.Info }) {
  const answer = (document: (resource: string, issuer: string) => object) => {
    const resource = OAuth.signInResource(options.settings(), options.resource)
    return resource ? Http.json(document(resource, new URL(resource).origin)) : Http.error("not_found", "Not found")
  }
  const protectedResource = (resource: string, issuer: string) =>
    ({
      resource,
      authorization_servers: [issuer],
      scopes_supported: [OAuth.SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: "Yellow Duck",
    }) satisfies OAuthMetadata.Resource
  const server = (_: string, issuer: string) =>
    ({
      issuer,
      // The Studio consent page.
      authorization_endpoint: `${issuer}/oauth/authorize`,
      token_endpoint: `${issuer}${Api.routes.oauth.token.path}`,
      revocation_endpoint: `${issuer}${Api.routes.oauth.revoke.path}`,
      scopes_supported: [OAuth.SCOPE],
      response_types_supported: ["code"],
      response_modes_supported: ["query"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      revocation_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    }) satisfies OAuthMetadata.Server

  return new Hono()
    .get(Api.routes.oauthMetadata.resource.path, () => answer(protectedResource))
    .get(Api.routes.oauthMetadata.resourceRoot.path, () => answer(protectedResource))
    .get(Api.routes.oauthMetadata.server.path, () => answer(server))
}
