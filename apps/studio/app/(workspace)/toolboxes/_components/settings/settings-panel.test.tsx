import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { SettingsPanel } from "./settings-panel";

const mocks = vi.hoisted(() => ({
  maintainers: vi.fn(),
  users: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      maintainers: (...args: unknown[]) => mocks.maintainers(...args),
    },
    user: {
      list: (...args: unknown[]) => mocks.users(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000003";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000001";
const HASH = "a".repeat(64);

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

const bob = {
  id: BOB_ID,
  email: "bob@example.test",
  name: "Bob",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

function spec(): Toolbox.Spec {
  return Toolbox.Spec.parse({
    name: "orders",
    description: "Read orders.",
    category: "sales",
    prefix: "orders",
    enabled: true,
    sources: [],
  });
}

function detail(overrides: Partial<Toolbox.Detail> = {}): Toolbox.Detail {
  return Toolbox.Detail.parse({
    id: TOOLBOX_ID,
    spec: spec(),
    draftVersion: 1,
    draftHash: HASH,
    publishedVersion: 1,
    publishedHash: HASH,
    publishedAt: STAMP,
    lastTest: null,
    ownerID: ADMIN_ID,
    ownerName: "Admin",
    visibility: "private",
    maintainers: [{ id: ADMIN_ID, name: "Admin" }],
    reviewState: null,
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  });
}

beforeEach(() => {
  clearClientCache();
  mocks.maintainers.mockReset();
  mocks.users.mockReset().mockResolvedValue([admin, alice, bob]);
});

afterEach(() => clearClientCache());

it("lets an admin pick maintainers and visibility and saves them", async () => {
  const saved = detail({
    visibility: "org",
    maintainers: [{ id: ADMIN_ID, name: "Admin" }],
  });
  mocks.maintainers.mockResolvedValue(saved);
  const onDetailChange = vi.fn();
  render(
    <SettingsPanel
      detail={detail()}
      user={admin}
      onDetailChange={onDetailChange}
    />,
  );

  expect(await screen.findByText("Admin")).toBeInTheDocument();
  await waitFor(() => expect(mocks.users).toHaveBeenCalledTimes(1));

  fireEvent.click(screen.getByRole("combobox", { name: "Visibility" }));
  fireEvent.click(await screen.findByText("Organization"));

  fireEvent.click(screen.getByRole("combobox", { name: "Add maintainer" }));
  fireEvent.click(await screen.findByText("Alice (alice@example.test)"));
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(
    screen.getByRole("button", { name: "Remove Alice" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Remove Admin" }));

  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
  await waitFor(() =>
    expect(mocks.maintainers).toHaveBeenCalledWith(TOOLBOX_ID, {
      maintainers: [ALICE_ID],
      visibility: "org",
    }),
  );
  expect(await screen.findByText("Settings saved.")).toBeInTheDocument();
  expect(onDetailChange).toHaveBeenCalledWith(saved);
});

it("lets a maintainer add another maintainer by user ID without the admin user list", async () => {
  const saved = detail({
    maintainers: [
      { id: ADMIN_ID, name: "Admin" },
      { id: ALICE_ID, name: "Alice" },
      { id: BOB_ID, name: "Bob" },
    ],
    visibility: "private",
  });
  mocks.maintainers.mockResolvedValue(saved);
  render(
    <SettingsPanel
      detail={detail({
        maintainers: [
          { id: ADMIN_ID, name: "Admin" },
          { id: ALICE_ID, name: "Alice" },
        ],
      })}
      user={alice}
      onDetailChange={vi.fn()}
    />,
  );

  expect(mocks.users).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Add maintainer"), {
    target: { value: BOB_ID },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add" }));
  expect(
    screen.getByRole("button", { name: `Remove ${BOB_ID}` }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save settings" }));
  await waitFor(() =>
    expect(mocks.maintainers).toHaveBeenCalledWith(TOOLBOX_ID, {
      maintainers: [ADMIN_ID, ALICE_ID, BOB_ID],
      visibility: "private",
    }),
  );
});

it("shows read-only settings to a contributor who does not maintain the toolbox", () => {
  render(
    <SettingsPanel detail={detail()} user={alice} onDetailChange={vi.fn()} />,
  );
  expect(
    screen.getByText(
      "Only the toolbox maintainers or an admin can change these settings.",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save settings" })).toBeNull();
  expect(mocks.users).not.toHaveBeenCalled();
});
