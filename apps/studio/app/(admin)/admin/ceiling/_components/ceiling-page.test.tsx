import type { Registry } from "@xone/contracts/registry";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { CeilingPage } from "./ceiling-page";

const mocks = vi.hoisted(() => ({
  ceiling: vi.fn(),
  setCeiling: vi.fn(),
  list: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    settings: {
      ceiling: (...args: unknown[]) => mocks.ceiling(...args),
      setCeiling: (...args: unknown[]) => mocks.setCeiling(...args),
    },
    registry: {
      list: (...args: unknown[]) => mocks.list(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";
const POLICY_A = "pol_01900000-0000-7000-8000-000000000001";
const POLICY_B = "pol_01900000-0000-7000-8000-000000000002";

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

const policies: Registry.Summary[] = [
  {
    id: POLICY_A,
    kind: "policy",
    name: "Baseline",
    category: "common",
    description: "",
    updatedAt: STAMP,
  },
  {
    id: POLICY_B,
    kind: "policy",
    name: "Strict",
    category: "common",
    description: "",
    updatedAt: STAMP,
  },
];

function renderCeiling(user: typeof admin | typeof contributor) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      <CeilingPage />
    </AuthProvider>,
  );
}

async function pickOption(name: string) {
  fireEvent.click(screen.getByRole("combobox", { name: "Policy" }));
  fireEvent.click(await screen.findByText(name));
}

beforeEach(() => {
  clearClientCache();
  mocks.ceiling.mockReset();
  mocks.setCeiling.mockReset();
  mocks.list.mockReset().mockResolvedValue(policies);
});

afterEach(() => clearClientCache());

it("loads the default, disables Save until changed and saves a policy", async () => {
  mocks.ceiling
    .mockResolvedValueOnce({ policyID: null, revision: 0 })
    .mockResolvedValue({ policyID: POLICY_A, revision: 1 });
  mocks.setCeiling.mockResolvedValue({ policyID: POLICY_A, revision: 1 });
  renderCeiling(admin);

  const select = await screen.findByRole("combobox", { name: "Policy" });
  expect(select).toHaveValue("Platform settings default");
  expect(mocks.list).toHaveBeenCalledWith({ kind: "policy" });
  const save = screen.getByRole("button", { name: "Save ceiling" });
  expect(save).toBeDisabled();

  await pickOption("Baseline");
  expect(save).toBeEnabled();
  fireEvent.click(save);

  await waitFor(() =>
    expect(mocks.setCeiling).toHaveBeenCalledWith({
      policyID: POLICY_A,
      revision: 0,
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Saved"),
  );
  expect(save).toBeDisabled();
});

it("lets a contributor view the ceiling without saving", async () => {
  mocks.ceiling.mockResolvedValue({ policyID: POLICY_A, revision: 1 });
  renderCeiling(contributor);

  const select = await screen.findByRole("combobox", { name: "Policy" });
  expect(select).toHaveValue("Baseline");
  expect(select).toBeDisabled();
  expect(
    screen.queryByRole("button", { name: "Save ceiling" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByText("Only administrators can change the policy ceiling."),
  ).toBeInTheDocument();
  expect(mocks.setCeiling).not.toHaveBeenCalled();
});

it("clears the ceiling to the platform settings default", async () => {
  mocks.ceiling
    .mockResolvedValueOnce({ policyID: POLICY_A, revision: 1 })
    .mockResolvedValue({ policyID: null, revision: 2 });
  mocks.setCeiling.mockResolvedValue({ policyID: null, revision: 2 });
  renderCeiling(admin);

  const select = await screen.findByRole("combobox", { name: "Policy" });
  expect(select).toHaveValue("Baseline");
  const save = screen.getByRole("button", { name: "Save ceiling" });
  expect(save).toBeDisabled();

  await pickOption("Platform settings default");
  expect(save).toBeEnabled();
  fireEvent.click(save);

  await waitFor(() =>
    expect(mocks.setCeiling).toHaveBeenCalledWith({
      policyID: null,
      revision: 1,
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Saved"),
  );
});

it("shows a conflict error and recovers by reloading", async () => {
  mocks.ceiling
    .mockResolvedValueOnce({ policyID: null, revision: 0 })
    .mockResolvedValue({ policyID: POLICY_B, revision: 1 });
  mocks.setCeiling.mockRejectedValueOnce(
    Object.assign(
      new Error("The policy ceiling changed in storage; reload and retry."),
      {
        status: 409,
        fields: [
          {
            path: ["revision"],
            message: "The policy ceiling changed in storage; reload and retry.",
          },
        ],
      },
    ),
  );
  renderCeiling(admin);

  const select = await screen.findByRole("combobox", { name: "Policy" });
  expect(select).toHaveValue("Platform settings default");
  await pickOption("Baseline");
  fireEvent.click(screen.getByRole("button", { name: "Save ceiling" }));

  expect(
    await screen.findByText(
      "The policy ceiling changed in storage; reload and retry.",
    ),
  ).toBeInTheDocument();
  expect(mocks.ceiling).toHaveBeenCalledTimes(1);

  fireEvent.click(screen.getByRole("button", { name: "Reload ceiling" }));
  await waitFor(() => expect(mocks.ceiling).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(screen.getByRole("combobox", { name: "Policy" })).toHaveValue(
      "Strict",
    ),
  );
  expect(
    screen.queryByText(
      "The policy ceiling changed in storage; reload and retry.",
    ),
  ).not.toBeInTheDocument();
});
