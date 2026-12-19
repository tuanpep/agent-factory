import type { Connection } from "@xone/contracts/connection";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache, resourceCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { ConnectionsPage } from "./connections-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  remove: vi.fn(),
  oauthStart: vi.fn(),
  toolboxes: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("../_lib/connection-api", () => ({
  connectionApi: {
    list: (...args: unknown[]) => mocks.list(...args),
    remove: (...args: unknown[]) => mocks.remove(...args),
    oauthStart: (...args: unknown[]) => mocks.oauthStart(...args),
  },
}));

vi.mock("../_lib/navigation", () => ({
  navigateToAuthorization: (...args: unknown[]) => mocks.navigate(...args),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      list: (...args: unknown[]) => mocks.toolboxes(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const TOOLBOX_ID_2 = "tbx_01900000-0000-7000-8000-000000000006";

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const contributor = {
  id: ADMIN_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function connection(
  overrides: Partial<Connection.Metadata> = {},
): Connection.Metadata {
  return {
    id: "con_01900000-0000-7000-8000-000000000010",
    toolboxID: TOOLBOX_ID,
    authSchemeID: "orders_key",
    scope: "personal",
    status: "authorized",
    ownerID: ADMIN_ID,
    ownerName: "Admin",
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
  };
}

const sharedOAuth = connection({
  id: "con_01900000-0000-7000-8000-000000000011",
  toolboxID: TOOLBOX_ID_2,
  authSchemeID: "orders_oauth",
  scope: "shared",
  status: "needs_authorization",
  ownerID: null,
  ownerName: null,
  scopes: ["orders.read"],
  fingerprint: {
    toolboxID: TOOLBOX_ID_2,
    authSchemeID: "orders_oauth",
    type: "oauth2",
    hosts: ["api.orders.example.com"],
    scheme: "https",
    flow: "authorizationCode",
    authorizationUrl: "https://auth.example.com/authorize",
    tokenUrl: "https://auth.example.com/token",
    scopes: ["orders.read"],
    clientRegistrationID: "client-1",
  },
});

const toolboxes = [
  Toolbox.Summary.parse({
    id: TOOLBOX_ID,
    name: "Orders",
    description: "",
    category: "common",
    prefix: "orders",
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
  }),
  Toolbox.Summary.parse({
    id: TOOLBOX_ID_2,
    name: "Billing",
    description: "",
    category: "common",
    prefix: "billing",
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
  }),
];

function renderPage(user: typeof admin | typeof contributor) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <ConnectionsPage />
    </AuthProvider>,
  );
}

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset();
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.oauthStart.mockReset().mockResolvedValue({
    authorizationUrl: "https://auth.example.com/authorize?state=abc",
  });
  mocks.toolboxes.mockReset().mockResolvedValue(toolboxes);
  mocks.navigate.mockReset();
});

afterEach(() => clearClientCache());

it("lists personal connections and, for admins, shared connections with metadata only", async () => {
  const personalOAuth = connection({
    id: "con_01900000-0000-7000-8000-000000000012",
    authSchemeID: "billing_oauth",
    status: "needs_authorization",
    fingerprint: {
      ...sharedOAuth.fingerprint,
      authSchemeID: "billing_oauth",
    },
  });
  mocks.list.mockResolvedValue([connection(), personalOAuth, sharedOAuth]);
  renderPage(admin);

  expect(
    await screen.findByRole("region", {
      name: "Scrollable Personal connections table",
    }),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Orders")).toHaveLength(2);
  expect(screen.getAllByText("Authorized").length).toBeGreaterThan(0);
  expect(screen.getAllByText("Needs authorization").length).toBe(2);
  expect(screen.getByText("Billing")).toBeInTheDocument();
  expect(screen.getByText("orders.read")).toBeInTheDocument();
  expect(screen.getByText("Organization")).toBeInTheDocument();
  expect(screen.getAllByText("You")).toHaveLength(2);
  expect(
    screen.getByRole("button", {
      name: "Authorize Orders · billing_oauth",
    }),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText(/token/i)).toBeNull();
  expect(screen.queryByDisplayValue(/secret/i)).toBeNull();
  expect(screen.getByRole("link", { name: "New connection" })).toHaveAttribute(
    "href",
    "/connections/new",
  );
});

it("hides shared connections from contributors", async () => {
  mocks.list.mockResolvedValue([connection(), sharedOAuth]);
  renderPage(contributor);

  await screen.findByRole("cell", { name: "Orders" });
  expect(screen.queryByText("Shared connections")).toBeNull();
  expect(screen.queryByText("Billing")).toBeNull();
  expect(screen.queryByRole("button", { name: /Authorize/ })).toBeNull();
});

it("starts OAuth authorization for a needs-authorization connection and navigates to the provider URL", async () => {
  mocks.list.mockResolvedValue([sharedOAuth]);
  renderPage(admin);
  const button = await screen.findByRole("button", {
    name: "Authorize Billing · orders_oauth",
  });
  fireEvent.click(button);

  await waitFor(() =>
    expect(mocks.oauthStart).toHaveBeenCalledWith({
      toolboxID: TOOLBOX_ID_2,
      authSchemeID: "orders_oauth",
      scope: "shared",
      connectionID: sharedOAuth.id,
    }),
  );
  await waitFor(() =>
    expect(mocks.navigate).toHaveBeenCalledWith(
      "https://auth.example.com/authorize?state=abc",
    ),
  );
});

it("offers authorization for an already-authorized OAuth connection so it can be re-authorized", async () => {
  const authorizedOAuth = connection({
    ...sharedOAuth,
    status: "authorized",
  });
  mocks.list.mockResolvedValue([authorizedOAuth]);
  renderPage(admin);

  const button = await screen.findByRole("button", {
    name: "Authorize Billing · orders_oauth",
  });
  fireEvent.click(button);

  await waitFor(() =>
    expect(mocks.oauthStart).toHaveBeenCalledWith({
      toolboxID: TOOLBOX_ID_2,
      authSchemeID: "orders_oauth",
      scope: "shared",
      connectionID: authorizedOAuth.id,
    }),
  );
});

it("invalidates the cached connection detail when a connection is deleted", async () => {
  const target = connection();
  const detailKey = `connection.detail:${target.id}`;
  await resourceCache.ensure(detailKey, () => Promise.resolve(target));
  mocks.list.mockResolvedValueOnce([target]).mockResolvedValueOnce([]);
  renderPage(admin);
  await screen.findByRole("cell", { name: "Orders" });

  fireEvent.click(
    screen.getByRole("button", { name: "Delete Orders · orders_key" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Delete connection",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete connection" }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );

  let reloaded = false;
  await resourceCache.ensure(detailKey, () => {
    reloaded = true;
    return Promise.reject(
      Object.assign(new Error("Not found"), { status: 404 }),
    );
  });
  expect(reloaded).toBe(true);
});

it("deletes a connection through the confirmation and shows an error when it fails", async () => {
  mocks.list.mockResolvedValueOnce([connection()]).mockResolvedValueOnce([]);
  mocks.remove.mockRejectedValueOnce(new Error("Could not delete"));
  renderPage(admin);
  await screen.findByRole("cell", { name: "Orders" });

  fireEvent.click(
    screen.getByRole("button", { name: "Delete Orders · orders_key" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Delete connection",
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete connection" }),
  );
  expect(
    await within(dialog).findByText("Could not delete"),
  ).toBeInTheDocument();
  expect(mocks.remove).toHaveBeenCalledTimes(1);

  mocks.remove.mockResolvedValueOnce(undefined);
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Delete connection" }),
  );
  await waitFor(() =>
    expect(mocks.remove).toHaveBeenCalledWith(connection().id),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Deleted connection Orders · orders_key.",
  );
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
});
