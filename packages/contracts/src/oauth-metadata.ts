export * as OAuthMetadata from "./oauth-metadata"

import { z } from "zod"

/** What an MCP client reads to find out how to sign in. See docs/proposals/mcp-sign-in.md. */

/** Protected resource metadata (RFC 9728) of the MCP endpoint. */
export const Resource = z.object({
  resource: z.string(),
  authorization_servers: z.array(z.string()),
  scopes_supported: z.array(z.string()),
  bearer_methods_supported: z.array(z.string()),
  resource_name: z.string(),
})
export type Resource = z.infer<typeof Resource>

/** Authorization server metadata (RFC 8414). */
export const Server = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  revocation_endpoint: z.string(),
  scopes_supported: z.array(z.string()),
  response_types_supported: z.array(z.string()),
  response_modes_supported: z.array(z.string()),
  grant_types_supported: z.array(z.string()),
  code_challenge_methods_supported: z.array(z.string()),
  token_endpoint_auth_methods_supported: z.array(z.string()),
  revocation_endpoint_auth_methods_supported: z.array(z.string()),
  client_id_metadata_document_supported: z.boolean(),
  authorization_response_iss_parameter_supported: z.boolean(),
})
export type Server = z.infer<typeof Server>
