export * as DirectorySyncRoutes from "./directory-sync"

import { Scim } from "../scim"

/** Admin management of the company directory sync. */
export const directorySync = {
  status: { method: "GET", path: "/api/directory-sync", response: Scim.Status },
  createCredential: { method: "POST", path: "/api/directory-sync/credential", response: Scim.CredentialCreated },
  revokeCredential: { method: "DELETE", path: "/api/directory-sync/credential" },
  mapGroup: { method: "PUT", path: "/api/directory-sync/groups/:groupID", body: Scim.Mapping, response: Scim.Status },
} as const

/** SCIM 2.0, called by the company directory with its own credential only. */
export const scim = {
  config: { method: "GET", path: "/api/scim/v2/ServiceProviderConfig" },
  resourceTypes: { method: "GET", path: "/api/scim/v2/ResourceTypes" },
  schemas: { method: "GET", path: "/api/scim/v2/Schemas" },
  users: { method: "GET", path: "/api/scim/v2/Users" },
  createUser: { method: "POST", path: "/api/scim/v2/Users", body: Scim.UserBody },
  user: { method: "GET", path: "/api/scim/v2/Users/:id" },
  replaceUser: { method: "PUT", path: "/api/scim/v2/Users/:id", body: Scim.UserBody },
  patchUser: { method: "PATCH", path: "/api/scim/v2/Users/:id", body: Scim.PatchBody },
  removeUser: { method: "DELETE", path: "/api/scim/v2/Users/:id" },
  groups: { method: "GET", path: "/api/scim/v2/Groups" },
  createGroup: { method: "POST", path: "/api/scim/v2/Groups", body: Scim.GroupBody },
  group: { method: "GET", path: "/api/scim/v2/Groups/:id" },
  replaceGroup: { method: "PUT", path: "/api/scim/v2/Groups/:id", body: Scim.GroupBody },
  patchGroup: { method: "PATCH", path: "/api/scim/v2/Groups/:id", body: Scim.PatchBody },
  removeGroup: { method: "DELETE", path: "/api/scim/v2/Groups/:id" },
} as const
