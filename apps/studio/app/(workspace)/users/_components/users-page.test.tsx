import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { UsersPage } from "./users-page";

const navigation = vi.hoisted(() => ({
  search: "",
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/users",
  useRouter: () => ({ replace: navigation.replace }),
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  resetPassword: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    user: {
      list: (...args: unknown[]) => mocks.list(...args),
      resetPassword: (...args: unknown[]) => mocks.resetPassword(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ADMIN_ID = "usr_01900000-0000-7000-8000-000000000001";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";

const admin = {
  id: ADMIN_ID,
  email: "admin@example.test",
  name: "Admin",
  role: "admin",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const alice = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
} as const;

beforeEach(() => {
  clearClientCache();
  navigation.search = "";
  navigation.replace.mockReset();
  mocks.list.mockReset();
  mocks.resetPassword.mockReset();
});

afterEach(() => clearClientCache());

it("shows the AdminOnly refusal to contributors and loads nothing", () => {
  render(
    <AuthProvider value={{ user: alice, logout: vi.fn() }}>
      <AdminOnly>
        <UsersPage />
      </AdminOnly>
    </AuthProvider>,
  );

  expect(screen.getByText("Admin role required")).toBeInTheDocument();
  expect(
    screen.getByText("This page is limited to administrators."),
  ).toBeInTheDocument();
  expect(screen.queryByRole("heading", { name: "Users" })).toBeNull();
  expect(mocks.list).not.toHaveBeenCalled();
});

it("lists users as a P1 catalog with create and edit routes", async () => {
  mocks.list.mockResolvedValue([admin, alice]);
  render(<UsersPage />);

  expect(await screen.findByRole("link", { name: "Alice" })).toHaveAttribute(
    "href",
    `/users/${ALICE_ID}`,
  );
  expect(screen.getByRole("link", { name: "Create user" })).toHaveAttribute(
    "href",
    "/users/new",
  );
  expect(screen.getByRole("link", { name: "Edit Alice" })).toHaveAttribute(
    "href",
    `/users/${ALICE_ID}`,
  );
  expect(screen.queryByLabelText(/^Email/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Create user" })).toBeNull();
});

it("filters the list from the URL search query", async () => {
  navigation.search = "q=alice";
  mocks.list.mockResolvedValue([admin, alice]);
  render(<UsersPage />);

  expect(
    await screen.findByRole("cell", { name: "Alice" }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("cell", { name: "Admin" })).toBeNull();
});

it("writes a new search to the URL", async () => {
  mocks.list.mockResolvedValue([admin]);
  render(<UsersPage />);
  await screen.findByRole("link", { name: "Admin" });

  fireEvent.change(screen.getByLabelText("Search users"), {
    target: { value: "admin" },
  });
  await waitFor(
    () =>
      expect(navigation.replace).toHaveBeenCalledWith("/users?q=admin", {
        scroll: false,
      }),
    { timeout: 1500 },
  );
});

it("resets a password in the modal, clears state on cancel and never shows the value", async () => {
  mocks.list.mockResolvedValue([admin, alice]);
  mocks.resetPassword.mockResolvedValue({ ...alice, updatedAt: STAMP });
  render(<UsersPage />);
  await screen.findByRole("cell", { name: "Alice" });

  fireEvent.click(
    screen.getByRole("button", { name: "Reset password for Alice" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Reset password for Alice",
  });
  const invalidInput = within(dialog).getByLabelText(/^Password/);
  fireEvent.change(invalidInput, { target: { value: "short" } });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Reset password" }),
  );
  await waitFor(() =>
    expect(invalidInput).toHaveAttribute("data-invalid", "true"),
  );
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "Fix these issues",
  );
  await waitFor(() => expect(invalidInput).toHaveFocus());
  expect(mocks.resetPassword).not.toHaveBeenCalled();

  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Reset password for Alice" }),
  );
  const reopened = await screen.findByRole("dialog", {
    name: "Reset password for Alice",
  });
  const input = within(reopened).getByLabelText(/^Password/);
  expect((input as HTMLInputElement).value).toBe("");
  fireEvent.change(input, { target: { value: "new-password-123" } });
  fireEvent.click(
    within(reopened).getByRole("button", { name: "Reset password" }),
  );

  await waitFor(() =>
    expect(mocks.resetPassword).toHaveBeenCalledWith(ALICE_ID, {
      password: "new-password-123",
    }),
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Reset password for Alice.",
  );
  expect(screen.queryByDisplayValue("new-password-123")).toBeNull();
  expect(screen.queryByText("new-password-123")).toBeNull();
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
});

it("keeps the reset modal open when the server rejects the new password", async () => {
  mocks.list.mockResolvedValue([admin, alice]);
  mocks.resetPassword.mockRejectedValueOnce(
    Object.assign(new Error("Password policy rejected"), { status: 400 }),
  );
  render(<UsersPage />);
  await screen.findByRole("cell", { name: "Alice" });

  fireEvent.click(
    screen.getByRole("button", { name: "Reset password for Alice" }),
  );
  const dialog = await screen.findByRole("dialog", {
    name: "Reset password for Alice",
  });
  fireEvent.change(within(dialog).getByLabelText(/^Password/), {
    target: { value: "new-password-123" },
  });
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Reset password" }),
  );

  expect(
    await within(dialog).findByText("Password policy rejected"),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("dialog", { name: "Reset password for Alice" }),
  ).toBeInTheDocument();
  expect(within(dialog).getByRole("alert")).toHaveTextContent(
    "Could not reset password",
  );
  expect(mocks.list).toHaveBeenCalledTimes(1);
});
