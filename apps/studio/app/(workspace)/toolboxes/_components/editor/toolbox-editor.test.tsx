import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { inWorkspace, VIEWER_HINT } from "@/test/workspace";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { ToolboxEditor } from "./toolbox-editor";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  validate: vi.fn(),
  testSource: vi.fn(),
  sync: vi.fn(),
  importDocument: vi.fn(),
  secretList: vi.fn(),
  versions: vi.fn(),
  version: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      update: (...args: unknown[]) => mocks.update(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
      validate: (...args: unknown[]) => mocks.validate(...args),
      testSource: (...args: unknown[]) => mocks.testSource(...args),
      sync: (...args: unknown[]) => mocks.sync(...args),
      import: (...args: unknown[]) => mocks.importDocument(...args),
      versions: (...args: unknown[]) => mocks.versions(...args),
      version: (...args: unknown[]) => mocks.version(...args),
    },
    secret: {
      list: (...args: unknown[]) => mocks.secretList(...args),
    },
  },
}));

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  pathname: "/toolboxes/tbx_01900000-0000-7000-8000-000000000005",
  search: "",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000003";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const NEW_ID = "tbx_01900000-0000-7000-8000-000000000099";
const STAMP = "2026-01-01T00:00:00.000Z";

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

const alice = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function spec(name = "orders"): Toolbox.Spec {
  return Toolbox.Spec.parse({
    name,
    description: "Read orders.",
    category: "sales",
    prefix: "orders",
    enabled: true,
    sources: [
      {
        type: "api",
        id: "orders-api",
        name: "Orders API",
        baseUrl: "https://orders.example/api",
        credentials: [
          {
            secret: "ORDERS_TOKEN",
            header: "Authorization",
            prefix: "Bearer ",
            host: "orders.example",
            scheme: "https",
          },
        ],
        allowHosts: ["orders.example"],
        limits: {
          timeoutMs: 5000,
          maxRequestBytes: 1024,
          maxResponseBytes: 2048,
          maxRedirects: 2,
          retries: 1,
          rateLimitPerMinute: 10,
        },
        operations: [
          {
            name: "get_order",
            description: "Look up one order.",
            method: "GET",
            path: "/orders/{id}",
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["id"],
              properties: { id: { type: "string" } },
            },
            fixed: { query: { expand: "items" } },
            response: { select: ["id", "status"], maxBytes: 1000 },
            risk: "read",
            category: "orders",
          },
        ],
      },
      {
        type: "native",
        id: "core",
        name: "Core tools",
        tools: ["read_file"],
        allowHosts: [],
      },
    ],
  });
}

function detail(overrides: Partial<Toolbox.Detail> = {}): Toolbox.Detail {
  return {
    id: TOOLBOX_ID,
    spec: spec(),
    draftVersion: 3,
    draftHash: "a".repeat(64),
    publishedVersion: 2,
    publishedHash: "a".repeat(64),
    publishedAt: STAMP,
    lastTest: null,
    ownerID: ALICE_ID,
    ownerName: "Alice",
    reviewState: "approved",
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  };
}

function renderEditor({
  user = admin,
  initial,
  isNew = false,
}: {
  user?: typeof admin | typeof alice;
  initial?: Toolbox.Detail;
  isNew?: boolean;
} = {}) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <ToolboxEditor detail={isNew ? undefined : (initial ?? detail())} />
    </AuthProvider>,
  );
}

/** A panel inside a tab: the frame shows these as a segmented control. */
const panel = (name: RegExp) => screen.getByRole("radio", { name });

async function menuItem(name: string) {
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  return screen.findByRole("menuitem", { name: new RegExp(`^${name}`) });
}

beforeEach(() => {
  clearClientCache();
  nav.search = "";
  nav.replace.mockReset();
  nav.push.mockReset();
  mocks.update.mockReset().mockResolvedValue(detail());
  mocks.create.mockReset().mockResolvedValue(detail({ id: NEW_ID }));
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.validate
    .mockReset()
    .mockResolvedValue({ ok: true, errors: [], tools: [] });
  mocks.testSource.mockReset().mockResolvedValue({
    tools: [{ name: "echo_ping", description: "Ping." }],
  });
  mocks.sync.mockReset();
  mocks.importDocument.mockReset();
  mocks.secretList.mockReset().mockResolvedValue([
    { name: "ORDERS_TOKEN", updatedAt: STAMP },
    { name: "OTHER_TOKEN", updatedAt: STAMP },
  ]);
});

afterEach(() => clearClientCache());

it("shows header meta and editable general fields for an admin", async () => {
  renderEditor();
  expect(
    await screen.findByRole("heading", { name: "orders" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("v2 is published and the draft matches it"),
  ).toBeInTheDocument();
  expect(screen.queryByText("Approved")).toBeNull();
  expect(screen.getByRole("switch", { name: /Enabled/ })).toBeChecked();
  expect(screen.getByRole("tab", { name: "Build" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(panel(/General/)).toBeChecked();
  // Nothing is waiting on a clean published draft, so there is no primary action.
  expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  const name = screen.getByLabelText(/^Name/);
  expect(name).toHaveValue("orders");
  expect(name).not.toHaveAttribute("readonly");
  const prefix = screen.getByLabelText(/^Prefix/);
  expect(prefix).toHaveValue("orders");
  expect(prefix).toHaveAttribute("readonly");
  expect(screen.getByText(/immutable after creation/i)).toBeInTheDocument();
  expect(await menuItem("Delete")).toBeInTheDocument();
});

it("marks a contributor who is not the owner as read-only with no delete", async () => {
  renderEditor({ user: alice, initial: detail({ ownerID: BOB_ID }) });
  expect(
    await screen.findByText(
      /Only the toolbox maintainers or an admin can edit/,
    ),
  ).toBeInTheDocument();
  expect(screen.getByLabelText(/^Name/)).toHaveAttribute("readonly");
  expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
  expect(screen.getByRole("button", { name: "Validate" })).toBeDisabled();
  expect(await menuItem("Fork")).toBeEnabled();
  expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
});

it("lets a contributor edit their own toolbox", async () => {
  renderEditor({ user: alice });
  expect(
    await screen.findByRole("heading", { name: "orders" }),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Only the toolbox owner/)).toBeNull();
  expect(screen.getByLabelText(/^Name/)).not.toHaveAttribute("readonly");
  expect(await menuItem("Delete")).toBeEnabled();
});

it("uses ?tab= and writes tab changes to the URL", async () => {
  nav.search = "tab=sources";
  renderEditor();
  expect(panel(/Source & credentials/)).toBeChecked();
  expect(screen.getAllByLabelText(/^Source name/)).toHaveLength(2);
  expect(screen.getByLabelText(/^Base URL/)).toHaveValue(
    "https://orders.example/api",
  );
  expect(screen.getByPlaceholderText("ORDERS_TOKEN")).toHaveValue(
    "ORDERS_TOKEN",
  );
  expect(screen.getByRole("checkbox", { name: /read_file/ })).toBeChecked();

  fireEvent.click(panel(/General/));
  expect(nav.replace).toHaveBeenCalledWith(`${nav.pathname}?tab=general`, {
    scroll: false,
  });
});

it("edits auth schemes on the Auth schemes tab and saves them with the draft", async () => {
  const authed = Toolbox.Spec.parse({
    ...spec(),
    auth: [
      {
        id: "orders_key",
        type: "apiKey",
        in: "header",
        name: "X-Api-Key",
        hosts: ["api.orders.example"],
        scheme: "https",
      },
      {
        id: "orders_oauth",
        type: "oauth2",
        flow: "authorizationCode",
        authorizationUrl: "https://auth.orders.example/authorize",
        tokenUrl: "https://auth.orders.example/token",
        scopes: ["orders.read"],
        hosts: ["api.orders.example"],
        scheme: "https",
      },
    ],
  });
  nav.search = "tab=auth";
  renderEditor({ initial: detail({ spec: authed }) });

  expect(panel(/Auth schemes/)).toBeChecked();
  const ids = screen.getAllByLabelText(/^Scheme ID/);
  expect(ids.map((input) => (input as HTMLInputElement).value)).toEqual([
    "orders_key",
    "orders_oauth",
  ]);
  expect(screen.getByLabelText(/^Parameter name/)).toHaveValue("X-Api-Key");
  expect(screen.getByLabelText(/^Authorization URL/)).toHaveValue(
    "https://auth.orders.example/authorize",
  );
  expect(screen.getByLabelText(/^Token URL/)).toHaveValue(
    "https://auth.orders.example/token",
  );

  fireEvent.change(screen.getByLabelText(/^Parameter name/), {
    target: { value: "X-Orders-Key" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  const [, body] = mocks.update.mock.calls[0] as [
    string,
    { auth: Toolbox.AuthScheme[] },
  ];
  expect(body.auth).toEqual([
    { ...authed.auth![0]!, name: "X-Orders-Key" },
    authed.auth![1],
  ]);
});

it("falls back to General for an unknown tab", async () => {
  nav.search = "tab=unknown";
  renderEditor();
  expect(panel(/General/)).toBeChecked();
});

it("renders multi-source cards, limits and credentials without secret values", async () => {
  nav.search = "tab=sources";
  renderEditor();
  expect(screen.getByText("Orders API")).toBeInTheDocument();
  expect(screen.getAllByText("Core tools").length).toBeGreaterThan(0);
  expect(
    screen.getByText("ORDERS_TOKEN → Authorization @ orders.example"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Values live in Secrets and are write-only/),
  ).toBeInTheDocument();
  expect(screen.queryByLabelText(/secret value/i)).toBeNull();
  expect(document.querySelector('input[type="password"]')).toBeNull();

  fireEvent.click(screen.getByRole("button", { name: "Limits & retries" }));
  expect(screen.getByLabelText("Timeout (ms)")).toHaveValue("5000");
  expect(screen.getByLabelText("Retries")).toBeInTheDocument();
});

it("saves a draft with all sources preserved and the expected draft version", async () => {
  renderEditor();
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "orders2" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  const [id, body] = mocks.update.mock.calls[0] as [
    string,
    Record<string, unknown>,
  ];
  expect(id).toBe(TOOLBOX_ID);
  expect(body.name).toBe("orders2");
  expect(body.prefix).toBe("orders");
  expect(body.expectedDraftVersion).toBe(3);
  const sources = body.sources as Toolbox.ToolboxSourceRef[];
  expect(sources).toHaveLength(2);
  const original = spec().sources;
  expect(sources[0]).toEqual(original[0]);
  expect(sources[1]).toEqual(original[1]);
  expect(await screen.findByText("Saved")).toBeInTheDocument();
});

it("validates the saved draft and shows errors, readable labels and tab badges", async () => {
  mocks.validate.mockResolvedValueOnce({
    ok: false,
    errors: [
      { path: ["sources", 0, "baseUrl"], message: "Enter a full URL" },
      { path: ["prefix"], message: "Bad prefix" },
    ],
    tools: [],
  });
  renderEditor();
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "Edited orders." },
  });
  mocks.update.mockResolvedValueOnce(detail({ draftVersion: 4 }));
  fireEvent.click(screen.getByRole("button", { name: "Validate" }));

  await waitFor(() => expect(mocks.validate).toHaveBeenCalledWith(TOOLBOX_ID));
  expect(mocks.update).toHaveBeenCalledWith(
    TOOLBOX_ID,
    expect.objectContaining({ expectedDraftVersion: 3 }),
  );
  expect(
    await screen.findByText("Validation found issues"),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/Orders API → Base URL: Enter a full URL/),
  ).toBeInTheDocument();
  expect(panel(/Source & credentials \(1\)/)).toBeInTheDocument();
  expect(panel(/General \(1\)/)).toBeInTheDocument();
  expect(screen.getByRole("tab", { name: /Build/ })).toHaveTextContent("2");
});

it("shows compiled tools after a successful validation", async () => {
  mocks.validate.mockResolvedValueOnce({
    ok: true,
    errors: [],
    tools: [
      {
        toolName: "orders_get_order",
        definition: {
          name: "orders_get_order",
          description: "Look up one order.",
          parameters: {},
          strict: true,
        },
        hash: "hash",
      },
    ],
  });
  renderEditor();
  fireEvent.click(screen.getByRole("button", { name: "Validate" }));
  expect(await screen.findByText("Validation passed")).toBeInTheDocument();
  expect(screen.getByText("1 tool")).toBeInTheDocument();
  expect(screen.getByText("orders_get_order")).toBeInTheDocument();
});

it("shows a 409 conflict and reloads only after confirmation", async () => {
  const current = detail({
    draftVersion: 4,
    spec: spec("server-name"),
    publishedHash: "c".repeat(64),
  });
  mocks.update.mockRejectedValueOnce(
    new Client.Error(
      409,
      "Conflict on save",
      [{ path: ["expectedDraftVersion"], message: "Draft is at version 4" }],
      current,
    ),
  );
  renderEditor();
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "renamed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

  expect(
    await screen.findByText("This toolbox changed on the server"),
  ).toBeInTheDocument();
  expect(screen.getByText(/draft v4/)).toBeInTheDocument();
  expect(screen.getByLabelText(/^Name/)).toHaveValue("renamed");
  expect(
    screen.getByRole("link", { name: "Draft version" }),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));
  expect(await screen.findByText("Reload latest version?")).toBeInTheDocument();
  expect(screen.getByLabelText(/^Name/)).toHaveValue("renamed");
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));

  await waitFor(() =>
    expect(screen.getByLabelText(/^Name/)).toHaveValue("server-name"),
  );
  expect(screen.queryByText("This toolbox changed on the server")).toBeNull();
});

it("maps a delete refusal inside the confirmation dialog and deletes on success", async () => {
  mocks.remove
    .mockRejectedValueOnce(new Client.Error(400, "Used by: agent-one"))
    .mockResolvedValueOnce(undefined);
  renderEditor();
  fireEvent.click(await menuItem("Delete"));
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  expect(
    await within(dialog).findByText("Used by: agent-one"),
  ).toBeInTheDocument();
  expect(nav.push).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
  await waitFor(() => expect(nav.push).toHaveBeenCalledWith("/toolboxes"));
});

it("resets operation editor state after a 409 conflict reload on the Operations tab", async () => {
  const base = spec();
  const apiSource = base.sources[0];
  if (!apiSource || apiSource.type !== "api") throw new Error("Expected API");
  const reloadedSpec = Toolbox.Spec.parse({
    ...base,
    description: "Reloaded orders.",
    sources: [
      {
        ...apiSource,
        operations: [
          {
            ...apiSource.operations[0]!,
            description: "Reloaded order.",
            parameters: {
              type: "object",
              additionalProperties: false,
              required: ["ref"],
              properties: { ref: { type: "string" } },
            },
            fixed: { query: { server: "yes" } },
          },
        ],
      },
      ...base.sources.slice(1),
    ],
  });
  const current = detail({
    draftVersion: 4,
    spec: reloadedSpec,
    draftHash: "b".repeat(64),
    publishedHash: "c".repeat(64),
  });
  mocks.update.mockRejectedValueOnce(
    new Client.Error(
      409,
      "Conflict on save",
      [{ path: ["expectedDraftVersion"], message: "Draft is at version 4" }],
      current,
    ),
  );
  nav.search = "tab=operations&op=0:0";
  renderEditor();

  expect(screen.getByLabelText("Key 1")).toHaveValue("expand");
  expect(screen.getByLabelText("Value 1")).toHaveValue("items");
  fireEvent.change(screen.getByLabelText("Value 1"), {
    target: { value: "local" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
  expect(
    screen.getByLabelText("Parameters (Advanced JSON)"),
  ).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  expect(
    await screen.findByText("This toolbox changed on the server"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reload latest" }));
  expect(await screen.findByText("Reload latest version?")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));

  await waitFor(() =>
    expect(screen.getByLabelText("Key 1")).toHaveValue("server"),
  );
  expect(screen.getByLabelText("Value 1")).toHaveValue("yes");
  expect(screen.getByLabelText("Name 1")).toHaveValue("ref");
  expect(screen.queryByLabelText("Parameters (Advanced JSON)")).toBeNull();

  fireEvent.change(screen.getByLabelText("Value 1"), {
    target: { value: "edited" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Edit query as JSON" }));
  expect(screen.getByLabelText("Fixed query (JSON)")).toHaveValue(
    JSON.stringify({ server: "edited" }, null, 2),
  );
});

it("keeps tab and other params while selecting operations through ?op=", () => {
  nav.search = "tab=operations&op=0:0&q=keep";
  renderEditor();
  expect(panel(/Operations/)).toBeChecked();
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("get_order");
  fireEvent.click(screen.getByRole("button", { name: "Add operation" }));
  expect(nav.replace).toHaveBeenCalledWith(
    `${nav.pathname}?tab=operations&op=0%3A1&q=keep`,
    { scroll: false },
  );
  expect(screen.getByLabelText(/^Name(?! \d)/)).toHaveValue("get_item");
});

it("applies imported operations to the editor draft", async () => {
  const imported = Toolbox.HttpOperation.parse({
    name: "list_orders",
    description: "List orders.",
    method: "GET",
    path: "/orders",
    parameters: {
      type: "object",
      additionalProperties: false,
      properties: { status: { type: "string" } },
      required: [],
    },
    risk: "read",
    category: "orders",
  });
  const currentSpec = spec();
  const apiSource = currentSpec.sources[0];
  if (!apiSource || apiSource.type !== "api") throw new Error("Expected API");
  const importedSpec = Toolbox.Spec.parse({
    ...currentSpec,
    sources: [
      {
        ...apiSource,
        operations: [...apiSource.operations, imported],
      },
      ...currentSpec.sources.slice(1),
    ],
  });
  const importedDetail = detail({
    spec: importedSpec,
    draftVersion: 4,
  });
  const candidate = {
    key: "GET /orders",
    name: "list_orders",
    description: "List orders.",
    method: "GET",
    path: "/orders",
    risk: "read",
    category: "orders",
    compatible: true,
    warnings: [],
    operation: imported,
  };
  const preview = {
    detail: detail(),
    info: {
      title: "Orders",
      version: "1.0",
      baseUrl: "https://orders.example",
    },
    operations: [candidate],
    warnings: [],
    imported: [],
  };
  mocks.importDocument.mockResolvedValueOnce(preview).mockResolvedValueOnce({
    ...preview,
    detail: importedDetail,
    imported: ["GET /orders"],
  });
  nav.search = "tab=operations&op=0:0";
  renderEditor();
  fireEvent.click(screen.getByRole("button", { name: "Import OpenAPI" }));
  const dialog = await screen.findByRole("dialog", { name: "Import OpenAPI" });
  fireEvent.change(within(dialog).getByLabelText("OpenAPI JSON"), {
    target: {
      value: JSON.stringify({ openapi: "3.0.0", paths: {} }),
    },
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Inspect" }));
  expect(
    await within(dialog).findByRole("checkbox", {
      name: /GET \/orders \(list_orders\)/,
    }),
  ).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "Add selected" }));
  expect(
    await within(dialog).findByText("Import complete"),
  ).toBeInTheDocument();
  expect(mocks.importDocument).toHaveBeenLastCalledWith(TOOLBOX_ID, {
    document: { openapi: "3.0.0", paths: {} },
    operations: ["GET /orders"],
    expectedDraftVersion: 3,
  });
  fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
  expect(
    screen.getByRole("button", { name: /^GET\s+list_orders\s+Read$/ }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save draft" })).toBeNull();
});

it("groups the panels under five tabs and writes tab changes to the URL", () => {
  renderEditor();
  const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent);
  expect(tabs).toEqual(["Build", "Test", "Release", "Operate", "Settings"]);
  fireEvent.click(screen.getByRole("tab", { name: "Release" }));
  expect(nav.replace).toHaveBeenLastCalledWith(`${nav.pathname}?tab=versions`, {
    scroll: false,
  });
  fireEvent.click(screen.getByRole("tab", { name: "Settings" }));
  expect(nav.replace).toHaveBeenLastCalledWith(`${nav.pathname}?tab=settings`, {
    scroll: false,
  });
});

it("offers the next release step for a changed draft", async () => {
  renderEditor({
    user: alice,
    initial: detail({ draftHash: "b".repeat(64), reviewState: null }),
  });
  expect(
    screen.getByText(
      "v2 is published and the draft has changes · publishing needs an admin's approval",
    ),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Submit for review" }));
  // Sending for approval happens in a dialog over the editor, wherever the person is.
  expect(
    await screen.findByRole("dialog", { name: "Submit for review" }),
  ).toBeInTheDocument();
  expect(nav.replace).not.toHaveBeenCalled();
});

it("says why export is unavailable before the first publish", async () => {
  renderEditor({
    initial: detail({ publishedVersion: null, publishedHash: null }),
  });
  const item = await menuItem("Export");
  expect(item).toHaveAttribute("data-disabled", "true");
  expect(item).toHaveTextContent("Nothing is published yet.");
});

it("keeps what a panel holds while another one is shown", async () => {
  nav.search = "tab=operations&op=0:0";
  const view = renderEditor();
  const editor = (
    <AuthProvider value={{ user: admin, logout: vi.fn() }}>
      <ToolboxEditor detail={detail()} />
    </AuthProvider>
  );
  fireEvent.click(screen.getByRole("button", { name: "Advanced JSON" }));
  nav.search = "tab=general";
  view.rerender(editor);
  expect(screen.queryByLabelText("Parameters (Advanced JSON)")).toBeNull();
  nav.search = "tab=operations&op=0:0";
  view.rerender(editor);
  expect(
    await screen.findByLabelText("Parameters (Advanced JSON)"),
  ).toBeInTheDocument();
});

it("lists the agents using the published version", async () => {
  mocks.version.mockResolvedValue({
    references: [
      { agentID: "helper", agentName: "Helper", version: 2, tools: [] },
    ],
  });
  mocks.versions.mockResolvedValue([{ version: 2, semver: "1.1.0" }]);
  nav.search = "tab=agents";
  renderEditor();
  expect(screen.getByRole("tab", { name: "Operate" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(await screen.findByRole("link", { name: "Helper" })).toHaveAttribute(
    "href",
    "/agents/helper",
  );
  expect(screen.getByText("1.1.0")).toBeInTheDocument();
  expect(mocks.version).toHaveBeenCalledWith(TOOLBOX_ID, 2);
});

it("preserves saved test cases when saving the draft", async () => {
  const tests: Toolbox.TestCase[] = [
    {
      operation: "get_order",
      arguments: { id: "42" },
      assertions: [{ status: "2xx" }],
    },
  ];
  renderEditor({
    initial: detail({
      spec: Toolbox.Spec.parse({ ...spec(), tests }),
    }),
  });
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "renamed" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  const [, body] = mocks.update.mock.calls[0] as [
    string,
    Record<string, unknown>,
  ];
  expect(body.tests).toEqual(tests);
});

it("creates a draft for a contributor and navigates to its editor", async () => {
  renderEditor({ user: alice, isNew: true });
  expect(
    await screen.findByRole("heading", { name: "New toolbox" }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "orders" },
  });
  fireEvent.change(screen.getByLabelText(/^Prefix/), {
    target: { value: "orders" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));
  const [body] = mocks.create.mock.calls[0] as [Record<string, unknown>];
  expect(body.name).toBe("orders");
  expect(body.prefix).toBe("orders");
  expect(body.sources).toHaveLength(1);
  await waitFor(() =>
    expect(nav.push).toHaveBeenCalledWith(`/toolboxes/${NEW_ID}`),
  );
});

function mcpSpec(name = "echo"): Toolbox.Spec {
  return Toolbox.Spec.parse({
    name,
    description: "Echo MCP tools.",
    prefix: "echo",
    enabled: true,
    sources: [
      {
        type: "mcp",
        id: "mcp",
        name: "Echo MCP",
        transport: {
          type: "http",
          url: "https://mcp.example.test/rpc",
          headers: { Authorization: "Bearer ${env:ECHO_TOKEN}" },
        },
        tools: ["ping"],
      },
    ],
  });
}

it("renders MCP source fields, tests the connection and syncs tool definitions", async () => {
  const initial = detail({ spec: mcpSpec() });
  const synced = detail({
    spec: mcpSpec(),
    draftVersion: 4,
    lastTest: null,
  });
  mocks.sync.mockResolvedValueOnce({
    detail: synced,
    diff: {
      tools: [{ toolName: "echo_ping", before: null, after: "b".repeat(64) }],
    },
  });
  nav.search = "tab=sources";
  renderEditor({ initial });

  expect(screen.getByLabelText(/^URL/)).toHaveValue(
    "https://mcp.example.test/rpc",
  );
  const headers = screen.getByRole("group", { name: "Headers" });
  expect(within(headers).getByLabelText("Value 1")).toHaveValue(
    "Bearer ${env:ECHO_TOKEN}",
  );
  expect(screen.getByText("ping")).toBeInTheDocument();
  expect(screen.getByText("MCP")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
  await waitFor(() =>
    expect(mocks.testSource).toHaveBeenCalledWith(TOOLBOX_ID, {
      sourceID: "mcp",
    }),
  );
  expect(await screen.findByText("Connection succeeded")).toBeInTheDocument();
  expect(await screen.findByText(/echo_ping/)).toBeInTheDocument();
  expect(mocks.validate).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole("button", { name: "Sync tools" }));
  await waitFor(() =>
    expect(mocks.sync).toHaveBeenCalledWith(TOOLBOX_ID, {
      sourceID: "mcp",
      expectedDraftVersion: 3,
    }),
  );
  expect(await screen.findByText("Sync complete")).toBeInTheDocument();
  expect(screen.getByText(/echo_ping/)).toBeInTheDocument();
  expect(screen.getByText(/added/)).toBeInTheDocument();
});

it("saves edited MCP source URL, headers and tool allowlist", async () => {
  mocks.update.mockResolvedValueOnce(detail({ spec: mcpSpec("echo2") }));
  nav.search = "tab=sources";
  renderEditor({ initial: detail({ spec: mcpSpec() }) });

  fireEvent.change(screen.getByLabelText(/^URL/), {
    target: { value: "https://new-mcp.example.test/rpc" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
  await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));
  const [, body] = mocks.update.mock.calls[0] as [
    string,
    Record<string, unknown>,
  ];
  const sources = body.sources as Toolbox.ToolboxSourceRef[];
  expect(sources).toHaveLength(1);
  expect(sources[0]).toEqual({
    type: "mcp",
    id: "mcp",
    name: "Echo MCP",
    transport: {
      type: "http",
      url: "https://new-mcp.example.test/rpc",
      headers: { Authorization: "Bearer ${env:ECHO_TOKEN}" },
    },
    tools: ["ping"],
  });
});

it("shows an owned toolbox read-only to a workspace viewer", async () => {
  renderEditor({
    user: inWorkspace(alice, "viewer"),
    initial: detail({ ownerID: ALICE_ID }),
  });
  expect(await screen.findByText(VIEWER_HINT)).toBeInTheDocument();
  expect(screen.getByLabelText(/^Name/)).toHaveAttribute("readonly");
  expect(
    screen.queryByRole("button", { name: "Submit for review" }),
  ).toBeNull();
  await menuItem("Export");
  expect(screen.queryByRole("menuitem", { name: /^Fork/ })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull();
});
