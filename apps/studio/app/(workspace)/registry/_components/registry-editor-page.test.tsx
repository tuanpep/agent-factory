import { Client } from "@xone/contracts/client";
import { Registry } from "@xone/contracts/registry";
import { screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { inWorkspace, VIEWER_HINT } from "@/test/workspace";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { RegistryEditPage, RegistryNewPage } from "./registry-editor-page";

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  usage: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/registry",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    registry: {
      get: (...args: unknown[]) => mocks.get(...args),
      usage: (...args: unknown[]) => mocks.usage(...args),
    },
    settings: {
      get: () => Promise.resolve({ registry: { allowEnv: [] } }),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const POLICY_ID = "pol_01900000-0000-7000-8000-000000000010";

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
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function policy(): Registry.Item {
  return Registry.Item.parse({
    id: POLICY_ID,
    kind: "policy",
    name: "safety",
    description: "Safety rules",
    category: "common",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { rules: { write_file: "deny" }, noRemember: [] },
  });
}

beforeEach(() => {
  clearClientCache();
  mocks.get.mockReset();
  mocks.usage.mockReset();
});

afterEach(() => clearClientCache());

it("renders /registry/new for admins without a usage loading state", async () => {
  render(
    <AuthProvider value={{ user: admin, logout: vi.fn() }}>
      <RegistryNewPage />
    </AuthProvider>,
  );
  expect(
    await screen.findByRole("heading", { name: "New registry item" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText("Usage is checked after the item is saved."),
  ).toBeInTheDocument();
  expect(screen.queryByText("Checking usage...")).toBeNull();
  expect(screen.getByRole("button", { name: /^Save and/ })).toBeInTheDocument();
});

it("refuses /registry/new for contributors", async () => {
  render(
    <AuthProvider value={{ user: contributor, logout: vi.fn() }}>
      <RegistryNewPage />
    </AuthProvider>,
  );
  expect(await screen.findByText("Admin role required")).toBeInTheDocument();
  expect(
    screen.getByText("This page is limited to administrators."),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "New registry item" }),
  ).toBeNull();
  expect(screen.queryByRole("button", { name: /^Save and/ })).toBeNull();
});

it("maps a missing item to a not-found state with a return link", async () => {
  mocks.get.mockRejectedValueOnce(new Client.Error(404, "Missing"));
  mocks.usage.mockRejectedValueOnce(new Client.Error(404, "Missing"));
  render(
    <AuthProvider value={{ user: admin, logout: vi.fn() }}>
      <RegistryEditPage id="missing" />
    </AuthProvider>,
  );
  expect(
    await screen.findByText("Registry item not found"),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to library" })).toHaveAttribute(
    "href",
    "/registry",
  );
});

it("renders read-only for contributors and editable for admins", async () => {
  mocks.get.mockResolvedValue(policy());
  mocks.usage.mockResolvedValue({ agents: [], ceiling: false });

  const contributorView = render(
    <AuthProvider value={{ user: contributor, logout: vi.fn() }}>
      <RegistryEditPage id={POLICY_ID} />
    </AuthProvider>,
  );
  expect(
    await screen.findByText(
      "Only administrators can create, edit or delete registry items.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /^Save and/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  expect(
    await screen.findByRole("menuitem", { name: "Export manifest" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("menuitem", { name: /^Delete/ })).toBeNull();
  contributorView.unmount();
  clearClientCache();

  render(
    <AuthProvider value={{ user: admin, logout: vi.fn() }}>
      <RegistryEditPage id={POLICY_ID} />
    </AuthProvider>,
  );
  expect(
    await screen.findByRole("heading", { name: "safety" }),
  ).toBeInTheDocument();
  // An unchanged item that is already saved offers no save button.
  expect(screen.queryByRole("button", { name: /^Save and/ })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "More actions" }));
  expect(
    await screen.findByRole("menuitem", { name: /^Delete/ }),
  ).toBeInTheDocument();
});

it.each([
  ["viewer", true, false],
  ["builder", true, true],
  ["viewer", false, true],
] as const)(
  "offers item writes to a %s maintainer with isolation %s: %s",
  async (role, enforced, writable) => {
    mocks.get.mockResolvedValue({
      ...policy(),
      maintainers: [{ id: ALICE_ID, name: "Alice" }],
    });
    mocks.usage.mockResolvedValue({ agents: [], ceiling: false });
    render(
      <AuthProvider
        value={{
          user: inWorkspace(contributor, role, enforced),
          logout: vi.fn(),
        }}
      >
        <RegistryEditPage id={POLICY_ID} />
      </AuthProvider>,
    );
    await screen.findByRole("heading", { name: "safety" });
    expect(screen.queryByText(VIEWER_HINT) === null).toBe(writable);
    expect(screen.queryByLabelText(/Changelog/) !== null).toBe(writable);
  },
);
