import { Connection } from "@xone/contracts/connection";
import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  emptyCreateForm,
  validateConnectionCreate,
  validateConnectionUpdate,
} from "./connection-form";

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const CONNECTION_ID = "con_01900000-0000-7000-8000-000000000009";
const STAMP = "2026-01-01T00:00:00.000Z";

const apiKeyScheme = Toolbox.AuthScheme.parse({
  id: "orders_key",
  type: "apiKey",
  in: "header",
  name: "X-Api-Key",
  hosts: ["api.orders.example.com"],
  scheme: "https",
});

const oauthScheme = Toolbox.AuthScheme.parse({
  id: "orders_oauth",
  type: "oauth2",
  flow: "authorizationCode",
  authorizationUrl: "https://auth.orders.example.com/authorize",
  tokenUrl: "https://auth.orders.example.com/token",
  scopes: ["orders.read"],
  hosts: ["api.orders.example.com"],
  scheme: "https",
});

const clientCredentialsScheme = Toolbox.AuthScheme.parse({
  id: "orders_client",
  type: "oauth2",
  flow: "clientCredentials",
  tokenUrl: "https://auth.orders.example.com/token",
  scopes: ["orders.read"],
  hosts: ["api.orders.example.com"],
  scheme: "https",
});

function metadata(overrides: Partial<Connection.Metadata> = {}) {
  return Connection.Metadata.parse({
    id: CONNECTION_ID,
    toolboxID: TOOLBOX_ID,
    authSchemeID: "orders_key",
    scope: "personal",
    status: "authorized",
    ownerID: "usr_01900000-0000-7000-8000-000000000001",
    ownerName: "Alice",
    scopes: [],
    tokenExpiresAt: null,
    fingerprint: {
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_key",
      type: "apiKey",
      hosts: ["api.orders.example.com"],
      scheme: "https",
      flow: null,
      authorizationUrl: null,
      tokenUrl: null,
      scopes: [],
      clientRegistrationID: null,
    },
    disabled: false,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  });
}

it("builds a personal apiKey connection input and requires a stored secret", () => {
  const missing = validateConnectionCreate(
    { ...emptyCreateForm(), toolboxID: TOOLBOX_ID, authSchemeID: "orders_key" },
    { scheme: apiKeyScheme, isAdmin: false },
  );
  expect(missing).toEqual({ issues: { secret: "Choose a stored secret." } });

  const found = validateConnectionCreate(
    {
      ...emptyCreateForm(),
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_key",
      secret: " ORDERS_KEY ",
    },
    { scheme: apiKeyScheme, isAdmin: false },
  );
  expect(found).toEqual({
    input: {
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_key",
      scope: "personal",
      secret: "ORDERS_KEY",
    },
  });
});

it("refuses shared scope for contributors and builds shared OAuth registration input for admins", () => {
  const contributor = validateConnectionCreate(
    {
      ...emptyCreateForm(),
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_key",
      scope: "shared",
      secret: "ORDERS_KEY",
    },
    { scheme: apiKeyScheme, isAdmin: false },
  );
  expect(contributor).toHaveProperty("issues.scope");

  const missing = validateConnectionCreate(
    {
      ...emptyCreateForm(),
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_oauth",
      scope: "shared",
    },
    { scheme: oauthScheme, isAdmin: true },
  );
  expect(missing).toHaveProperty("issues.clientID");
  expect(missing).toHaveProperty("issues.clientSecret");

  const found = validateConnectionCreate(
    {
      ...emptyCreateForm(),
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_oauth",
      scope: "shared",
      clientID: " client-1 ",
      clientSecret: "client-secret-value",
    },
    { scheme: oauthScheme, isAdmin: true },
  );
  expect(found).toEqual({
    input: {
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_oauth",
      scope: "shared",
      clientID: "client-1",
      clientSecret: "client-secret-value",
    },
  });
});

it("creates personal OAuth connections without client values and rejects client credentials personal", () => {
  const personal = validateConnectionCreate(
    {
      ...emptyCreateForm(),
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_oauth",
      scope: "personal",
    },
    { scheme: oauthScheme, isAdmin: false },
  );
  expect(personal).toEqual({
    input: {
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_oauth",
      scope: "personal",
    },
  });

  const refused = validateConnectionCreate(
    {
      ...emptyCreateForm(),
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_client",
      scope: "personal",
    },
    { scheme: clientCredentialsScheme, isAdmin: true },
  );
  expect(refused).toHaveProperty("issues.scope");
});

it("builds update input for secrets, shared OAuth client registration and disabled state", () => {
  expect(
    validateConnectionUpdate(
      { secret: "", clientID: "", clientSecret: "", disabled: true },
      metadata(),
    ),
  ).toEqual({ input: { disabled: true } });

  expect(
    validateConnectionUpdate(
      { secret: "NEW_KEY", clientID: "", clientSecret: "", disabled: false },
      metadata(),
    ),
  ).toEqual({ input: { disabled: false, secret: "NEW_KEY" } });

  const sharedOAuth = metadata({
    scope: "shared",
    ownerID: null,
    ownerName: null,
    authSchemeID: "orders_oauth",
    fingerprint: {
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_oauth",
      type: "oauth2",
      hosts: ["api.orders.example.com"],
      scheme: "https",
      flow: "authorizationCode",
      authorizationUrl: "https://auth.orders.example.com/authorize",
      tokenUrl: "https://auth.orders.example.com/token",
      scopes: ["orders.read"],
      clientRegistrationID: "client-1",
    },
  });
  expect(
    validateConnectionUpdate(
      {
        secret: "IGNORED",
        clientID: "client-2",
        clientSecret: "new-client-secret",
        disabled: false,
      },
      sharedOAuth,
    ),
  ).toEqual({
    input: {
      disabled: false,
      clientID: "client-2",
      clientSecret: "new-client-secret",
    },
  });
});
