import type { Connection } from "@xone/contracts/connection";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import {
  ConnectionCreatePage,
  ConnectionEditPage,
} from "./connection-form-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  oauthStart: vi.fn(),
  remove: vi.fn(),
  toolboxes: vi.fn(),
  toolbox: vi.fn(),
  secrets: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      list: (...args: unknown[]) => mocks.toolboxes(...args),
      get: (...args: unknown[]) => mocks.toolbox(...args),
    },
    secret: {
      list: (...args: unknown[]) => mocks.secrets(...args),
    },
  },
}));

vi.mock("../_lib/connection-api", () => ({
  connectionApi: {
    list: (...args: unknown[]) => mocks.list(...args),
    get: (...args: unknown[]) => mocks.get(...args),
    create: (...args: unknown[]) => mocks.create(...args),
    update: (...args: unknown[]) => mocks.update(...args),
    oauthStart: (...args: unknown[]) => mocks.oauthStart(...args),
    remove: (...args: unknown[]) => mocks.remove(...args),
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const CONNECTION_ID = "con_01900000-0000-7000-8000-000000000009";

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

const summary = Toolbox.Summary.parse({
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
});

const spec = Toolbox.Spec.parse({
  name: "orders",
  prefix: "orders",
  sources: [{ type: "api", baseUrl: "https://orders.example/api" }],
  auth: [
    {
      id: "orders_key",
      type: "apiKey",
      in: "header",
      name: "X-Api-Key",
      hosts: ["api.orders.example.com"],
      scheme: "https",
    },
    {
      id: "orders_oauth",
      type: "oauth2",
      flow: "authorizationCode",
      authorizationUrl: "https://auth.orders.example/authorize",
      tokenUrl: "https://auth.orders.example/token",
      scopes: ["orders.read"],
      hosts: ["api.orders.example.com"],
      scheme: "https",
    },
  ],
});

const detail = {
  id: TOOLBOX_ID,
  spec,
  draftVersion: 1,
  draftHash: "a".repeat(64),
  publishedVersion: 1,
  publishedHash: "a".repeat(64),
  publishedAt: STAMP,
  lastTest: null,
  ownerID: null,
  ownerName: null,
  reviewState: null,
  review: null,
  createdAt: STAMP,
  updatedAt: STAMP,
};

function connection(
  overrides: Partial<Connection.Metadata> = {},
): Connection.Metadata {
  return {
    id: CONNECTION_ID,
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

function renderWithUser(
  ui: ReactNode,
  user: typeof admin | typeof contributor,
) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>{ui}</AuthProvider>,
  );
}

async function pick(name: string, option: string) {
  fireEvent.click(await screen.findByRole("combobox", { name }));
  fireEvent.click(await screen.findByText(option));
}

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset();
  mocks.get.mockReset();
  mocks.create.mockReset().mockResolvedValue(connection());
  mocks.update.mockReset().mockResolvedValue(connection());
  mocks.oauthStart.mockReset();
  mocks.remove.mockReset();
  mocks.toolboxes.mockReset().mockResolvedValue([summary]);
  mocks.toolbox.mockReset().mockResolvedValue(detail);
  mocks.secrets
    .mockReset()
    .mockResolvedValue([{ name: "ORDERS_KEY", updatedAt: STAMP }]);
  mocks.push.mockReset();
});

afterEach(() => clearClientCache());

it("creates a personal apiKey connection from the chosen toolbox scheme", async () => {
  renderWithUser(<ConnectionCreatePage />, admin);

  await pick("Toolbox", "Orders");
  expect(
    await screen.findByRole("combobox", { name: "Auth scheme" }),
  ).toHaveValue("orders_key (apiKey)");
  const secret = await screen.findByPlaceholderText("ORDERS_TOKEN");
  fireEvent.change(secret, { target: { value: "ORDERS_KEY" } });
  fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_key",
      scope: "personal",
      secret: "ORDERS_KEY",
    }),
  );
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/connections"));
});

it("requires a secret and admin scope before creating", async () => {
  renderWithUser(<ConnectionCreatePage />, contributor);

  await pick("Toolbox", "Orders");
  await screen.findByRole("combobox", { name: "Auth scheme" });
  fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

  expect(await screen.findByText("Fix these issues")).toBeInTheDocument();
  expect(screen.getByPlaceholderText("ORDERS_TOKEN")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  expect(mocks.create).not.toHaveBeenCalled();
});

it("creates a shared OAuth client registration as an administrator", async () => {
  renderWithUser(<ConnectionCreatePage />, admin);

  await pick("Toolbox", "Orders");
  await screen.findByRole("combobox", { name: "Auth scheme" });
  await pick("Auth scheme", "orders_oauth (oauth2 · authorizationCode)");
  await pick("Scope", "Shared");

  fireEvent.change(await screen.findByLabelText(/^OAuth client ID/), {
    target: { value: "client-1" },
  });
  fireEvent.change(screen.getByLabelText(/^OAuth client secret/), {
    target: { value: "client-secret-value" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({
      toolboxID: TOOLBOX_ID,
      authSchemeID: "orders_oauth",
      scope: "shared",
      clientID: "client-1",
      clientSecret: "client-secret-value",
    }),
  );
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/connections"));
});

it("edits a connection without prefilling secret values", async () => {
  mocks.get.mockResolvedValue(connection());
  mocks.update.mockResolvedValue(connection({ disabled: true }));
  renderWithUser(<ConnectionEditPage id={CONNECTION_ID} />, admin);

  expect(
    await screen.findByRole("heading", { name: "Edit connection" }),
  ).toBeInTheDocument();
  const secret = screen.getByPlaceholderText(
    "ORDERS_TOKEN",
  ) as HTMLInputElement;
  expect(secret.value).toBe("");
  expect(screen.queryByDisplayValue("ORDERS_KEY")).toBeNull();

  fireEvent.change(secret, { target: { value: "NEW_KEY" } });
  fireEvent.click(screen.getByRole("switch", { name: /Disabled/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(CONNECTION_ID, {
      disabled: true,
      secret: "NEW_KEY",
    }),
  );
  expect(screen.getByRole("status")).toHaveTextContent("Saved connection.");
  expect(
    (screen.getByPlaceholderText("ORDERS_TOKEN") as HTMLInputElement).value,
  ).toBe("");
});

it("invalidates the cached connection detail after saving an edit", async () => {
  mocks.get
    .mockResolvedValueOnce(connection({ disabled: false }))
    .mockResolvedValueOnce(connection({ disabled: true }));
  mocks.update.mockResolvedValue(connection({ disabled: true }));
  renderWithUser(<ConnectionEditPage id={CONNECTION_ID} />, admin);

  await screen.findByRole("heading", { name: "Edit connection" });
  fireEvent.click(screen.getByRole("switch", { name: /Disabled/ }));
  fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(mocks.get).toHaveBeenCalledTimes(2));
});

it("shows a not-found state for a missing connection", async () => {
  mocks.get.mockRejectedValueOnce(
    Object.assign(new Error("Not found"), { status: 404 }),
  );
  renderWithUser(<ConnectionEditPage id={CONNECTION_ID} />, admin);

  expect(
    await screen.findByRole("heading", { name: "Connection not found" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "Back to connections" }),
  ).toHaveAttribute("href", "/connections");
});
