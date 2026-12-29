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
  putSecret: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      list: (...args: unknown[]) => mocks.toolboxes(...args),
      get: (...args: unknown[]) => mocks.toolbox(...args),
    },
    secret: {
      list: (...args: unknown[]) => mocks.secrets(...args),
      put: (...args: unknown[]) => mocks.putSecret(...args),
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
    {
      id: "rating_auth",
      type: "apiKey",
      in: "header",
      name: "authorization",
      hosts: ["api.orders.example.com"],
      scheme: "https",
    },
    {
      id: "native_bearer",
      type: "bearer",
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
  mocks.list.mockReset().mockResolvedValue([]);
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
  mocks.putSecret.mockReset().mockResolvedValue(undefined);
  mocks.push.mockReset();
});

afterEach(() => clearClientCache());

// No race: these walk the whole form through its comboboxes, about 0.7 s idle and over 5 s on a loaded machine.
const SLOW_RENDER = 20_000;

it(
  "creates a personal apiKey connection from the chosen toolbox scheme",
  async () => {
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
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/connections"),
    );
    expect(mocks.putSecret).not.toHaveBeenCalled();
  },
  SLOW_RENDER,
);

it.each([
  {
    scheme: "native_bearer (bearer)",
    schemeID: "native_bearer",
    hint: "Paste the raw token without the Bearer prefix.",
    value: "example-test-token",
  },
  {
    scheme: "rating_auth (apiKey)",
    schemeID: "rating_auth",
    hint: "Paste the full Authorization header value. For a Bearer token, include the Bearer prefix.",
    value: "Bearer example-test-token",
  },
])(
  "saves a masked credential for $scheme before creating the connection",
  async ({ scheme, schemeID, hint, value }) => {
    const other = connection({
      authSchemeID: schemeID,
      ownerID: "another-user",
    });
    mocks.list.mockResolvedValue([
      other,
      { ...other, scope: "shared", ownerID: null },
    ]);
    renderWithUser(<ConnectionCreatePage />, contributor);
    await pick("Toolbox", "Orders");
    await pick("Auth scheme", scheme);
    const token = await screen.findByLabelText(/^Token/);
    expect(token).toHaveAttribute("type", "password");
    expect(token).toHaveAccessibleDescription(hint);
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    expect(await screen.findByText("Fix these issues")).toBeInTheDocument();
    expect(mocks.putSecret).not.toHaveBeenCalled();
    fireEvent.change(token, { target: { value } });
    const name = screen.getByText(/^CONNECTION_[A-F0-9_]+$/).textContent;
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));

    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/connections"),
    );
    expect(mocks.putSecret).toHaveBeenCalledExactlyOnceWith(name, {
      value,
      revision: 2_147_483_647,
    });
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
      toolboxID: TOOLBOX_ID,
      authSchemeID: schemeID,
      scope: "personal",
      secret: name,
    });
    expect(mocks.putSecret).toHaveBeenCalledBefore(mocks.create);
    expect(screen.queryByDisplayValue(value)).not.toBeInTheDocument();
  },
  SLOW_RENDER,
);

it(
  "offers the existing-secret path for a bearer scheme without writing a value",
  async () => {
    renderWithUser(<ConnectionCreatePage />, contributor);
    await pick("Toolbox", "Orders");
    await pick("Auth scheme", "native_bearer (bearer)");
    await pick("Credential source", "Use existing secret");
    fireEvent.change(await screen.findByPlaceholderText("ORDERS_TOKEN"), {
      target: { value: "ORDERS_KEY" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/connections"),
    );
    expect(mocks.putSecret).not.toHaveBeenCalled();
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
      toolboxID: TOOLBOX_ID,
      authSchemeID: "native_bearer",
      scope: "personal",
      secret: "ORDERS_KEY",
    });
  },
  SLOW_RENDER,
);

it.each(["orders_key (apiKey)", "native_bearer (bearer)"])(
  "preserves the existing secret on scope changes for %s",
  async (scheme) => {
    renderWithUser(<ConnectionCreatePage />, admin);
    await pick("Toolbox", "Orders");
    if (scheme.startsWith("native")) {
      await pick("Auth scheme", scheme);
      await pick("Credential source", "Use existing secret");
    }
    fireEvent.change(await screen.findByPlaceholderText("ORDERS_TOKEN"), {
      target: { value: "ORDERS_KEY" },
    });
    await pick("Scope", "Shared");
    expect(screen.getByPlaceholderText("ORDERS_TOKEN")).toHaveValue(
      "ORDERS_KEY",
    );
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    await waitFor(() =>
      expect(mocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ scope: "shared", secret: "ORDERS_KEY" }),
      ),
    );
    expect(mocks.putSecret).not.toHaveBeenCalled();
  },
  SLOW_RENDER,
);

it(
  "links to the owner's matching personal connection without writing a duplicate secret",
  async () => {
    const owned = connection({ authSchemeID: "rating_auth" });
    mocks.list.mockResolvedValue([
      { ...owned, id: "another-owner", ownerID: "another-user" },
      { ...owned, id: "shared-connection", scope: "shared", ownerID: null },
      owned,
    ]);
    renderWithUser(<ConnectionCreatePage />, admin);
    await pick("Toolbox", "Orders");
    await pick("Auth scheme", "rating_auth (apiKey)");
    fireEvent.change(await screen.findByLabelText(/^Token/), {
      target: { value: "Bearer example-test-token" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    expect(
      await screen.findByRole("link", { name: "Edit existing connection" }),
    ).toHaveAttribute("href", `/connections/${owned.id}`);
    expect(mocks.putSecret).not.toHaveBeenCalled();
    expect(mocks.create).not.toHaveBeenCalled();
  },
  SLOW_RENDER,
);

it(
  "does not expose a secret write error or try to connect when the write fails",
  async () => {
    const value = "example-test-token";
    mocks.putSecret.mockRejectedValueOnce(new Error(value));
    renderWithUser(<ConnectionCreatePage />, contributor);
    await pick("Toolbox", "Orders");
    await pick("Auth scheme", "native_bearer (bearer)");
    fireEvent.change(await screen.findByLabelText(/^Token/), {
      target: { value },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    expect(
      await screen.findByText(/Could not save the token/),
    ).toBeInTheDocument();
    expect(screen.queryByText(value)).not.toBeInTheDocument();
    expect(mocks.create).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/connections"),
    );
    const [[first], [second]] = mocks.putSecret.mock.calls;
    expect(first).not.toBe(second);
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ secret: second }),
    );
  },
  SLOW_RENDER,
);

it(
  "retries connection creation with only the saved secret name after a partial failure",
  async () => {
    const value = "example-test-token";
    mocks.create.mockRejectedValueOnce(new Error("Connection request failed"));
    renderWithUser(<ConnectionCreatePage />, contributor);
    await pick("Toolbox", "Orders");
    await pick("Auth scheme", "native_bearer (bearer)");
    fireEvent.change(await screen.findByLabelText(/^Token/), {
      target: { value },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    expect(
      await screen.findByText("Connection request failed"),
    ).toBeInTheDocument();
    const [[name]] = mocks.putSecret.mock.calls;
    expect(screen.getByRole("link", { name })).toHaveAttribute(
      "href",
      `/secrets/new?name=${name}`,
    );
    expect(screen.getByRole("link", { name: "Open Secrets" })).toHaveAttribute(
      "href",
      "/secrets",
    );
    expect(screen.getByText(/even if you cancel/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue(value)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/connections"),
    );
    expect(mocks.putSecret).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledTimes(2);
    expect(mocks.create.mock.calls[1]).toEqual(mocks.create.mock.calls[0]);
  },
  SLOW_RENDER,
);

it(
  "clears pasted and saved credentials when changing scheme or scope",
  async () => {
    mocks.create.mockRejectedValueOnce(new Error("Connection request failed"));
    renderWithUser(<ConnectionCreatePage />, admin);
    await pick("Toolbox", "Orders");
    await pick("Auth scheme", "native_bearer (bearer)");
    fireEvent.change(await screen.findByLabelText(/^Token/), {
      target: { value: "example-test-token" },
    });
    await pick("Auth scheme", "rating_auth (apiKey)");
    const token = await screen.findByLabelText(/^Token/);
    expect(token).toHaveValue("");
    fireEvent.change(token, { target: { value: "Bearer example-test-token" } });
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    expect(
      await screen.findByText("Connection request failed"),
    ).toBeInTheDocument();

    await pick("Scope", "Shared");
    expect(await screen.findByLabelText(/^Token/)).toHaveValue("");
    fireEvent.click(screen.getByRole("button", { name: "Save connection" }));
    expect(await screen.findByText("Fix these issues")).toBeInTheDocument();
    expect(mocks.putSecret).toHaveBeenCalledTimes(1);
    expect(mocks.create).toHaveBeenCalledTimes(1);
  },
  SLOW_RENDER,
);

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

it(
  "creates a shared OAuth client registration as an administrator",
  async () => {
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
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith("/connections"),
    );
  },
  SLOW_RENDER,
);

it("edits a connection without prefilling secret values", async () => {
  mocks.get.mockResolvedValue(connection({ authSchemeID: "rating_auth" }));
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
  expect(screen.getByRole("link", { name: "Open Secrets" })).toHaveAttribute(
    "href",
    "/secrets",
  );
  expect(mocks.toolbox).not.toHaveBeenCalled();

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
