import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { UsersPage } from "./users-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  resetPassword: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    user: {
      list: (...args: unknown[]) => mocks.list(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      update: (...args: unknown[]) => mocks.update(...args),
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
  mocks.list.mockReset();
  mocks.create.mockReset();
  mocks.update.mockReset();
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

it("creates a user, clears the form and reloads the list", async () => {
  const bob = {
    id: "usr_01900000-0000-7000-8000-000000000003",
    email: "bob@example.test",
    name: "Bob",
    role: "contributor",
    disabled: false,
    createdAt: STAMP,
    updatedAt: STAMP,
  };
  mocks.list.mockResolvedValueOnce([admin]).mockResolvedValueOnce([admin, bob]);
  mocks.create.mockResolvedValue(bob);
  render(<UsersPage />);
  await screen.findByRole("cell", { name: "admin@example.test" });

  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: " bob@example.test " },
  });
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: " Bob " },
  });
  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "correct-horse-12" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));

  await waitFor(() =>
    expect(mocks.create).toHaveBeenCalledWith({
      email: "bob@example.test",
      name: "Bob",
      role: "contributor",
      password: "correct-horse-12",
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent("Created user Bob."),
  );
  expect((screen.getByLabelText(/^Email/) as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("");
  expect((screen.getByLabelText(/^Password/) as HTMLInputElement).value).toBe(
    "",
  );
  expect(screen.queryByDisplayValue("correct-horse-12")).toBeNull();
  expect(screen.queryByText("correct-horse-12")).toBeNull();
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(await screen.findByRole("cell", { name: "Bob" })).toBeInTheDocument();
});

it("validates create fields before calling the server", async () => {
  mocks.list.mockResolvedValue([]);
  render(<UsersPage />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: "bob@example.test" },
  });
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "Bob" },
  });
  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "short" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));

  await waitFor(() =>
    expect(screen.getByLabelText(/^Password/)).toHaveAttribute(
      "data-invalid",
      "true",
    ),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Fix these issues");
  expect(mocks.create).not.toHaveBeenCalled();
});

it("maps server field issues to the create form without clearing it", async () => {
  mocks.list.mockResolvedValue([]);
  mocks.create.mockRejectedValueOnce(
    Object.assign(new Error("Email is already registered"), {
      status: 400,
      fields: [{ path: ["email"], message: "Email is already registered" }],
    }),
  );
  render(<UsersPage />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: "bob@example.test" },
  });
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "Bob" },
  });
  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "correct-horse-12" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));

  expect(await screen.findByText("Fix these issues")).toBeInTheDocument();
  await waitFor(() =>
    expect(screen.getByLabelText(/^Email/)).toHaveAttribute(
      "aria-invalid",
      "true",
    ),
  );
  expect(screen.getAllByText("Email is already registered")).not.toHaveLength(
    0,
  );
  expect(screen.getByText("Could not create user")).toBeInTheDocument();
  expect((screen.getByLabelText(/^Email/) as HTMLInputElement).value).toBe(
    "bob@example.test",
  );
  expect(mocks.list).toHaveBeenCalledTimes(1);
});

it("shows a duplicate-email conflict message and no success status", async () => {
  mocks.list.mockResolvedValue([]);
  mocks.create.mockRejectedValueOnce(
    Object.assign(new Error("An account with that email already exists"), {
      status: 409,
    }),
  );
  render(<UsersPage />);
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(1));

  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: "admin@example.test" },
  });
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "Admin" },
  });
  fireEvent.change(screen.getByLabelText(/^Password/), {
    target: { value: "correct-horse-12" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));

  expect(
    await screen.findByText("An account with that email already exists"),
  ).toBeInTheDocument();
  expect(screen.queryByRole("status")).toBeNull();
  expect(mocks.list).toHaveBeenCalledTimes(1);
});

it("edits name, role and disabled in place and enables Save when changed", async () => {
  mocks.list
    .mockResolvedValueOnce([alice])
    .mockResolvedValueOnce([{ ...alice, name: "Alice B", disabled: true }]);
  mocks.update.mockResolvedValue({ ...alice, name: "Alice B", disabled: true });
  render(<UsersPage />);
  await screen.findByRole("cell", { name: "Alice" });

  fireEvent.click(screen.getByRole("button", { name: "Edit Alice" }));
  const save = screen.getByRole("button", { name: "Save Alice" });
  expect(save).toBeDisabled();
  expect(
    screen.getByText(
      "Disabling signs the user out everywhere and revokes active sessions.",
    ),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Name for Alice"), {
    target: { value: "Alice B" },
  });
  expect(save).toBeEnabled();
  fireEvent.click(screen.getByRole("switch", { name: "Disabled for Alice" }));
  fireEvent.click(save);

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(ALICE_ID, {
      name: "Alice B",
      role: "contributor",
      disabled: true,
    }),
  );
  await waitFor(() =>
    expect(screen.getByRole("status")).toHaveTextContent(
      "Updated user Alice B.",
    ),
  );
  await waitFor(() => expect(mocks.list).toHaveBeenCalledTimes(2));
  expect(
    screen.queryByRole("button", { name: "Save Alice" }),
  ).not.toBeInTheDocument();
  expect(
    await screen.findByRole("cell", { name: "Alice B" }),
  ).toBeInTheDocument();
});

it("validates an in-place edit and focuses the first invalid field", async () => {
  mocks.list.mockResolvedValue([alice]);
  render(<UsersPage />);
  await screen.findByRole("cell", { name: "Alice" });

  fireEvent.click(screen.getByRole("button", { name: "Edit Alice" }));
  fireEvent.change(screen.getByLabelText("Name for Alice"), {
    target: { value: " " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Alice" }));

  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Fix these issues",
  );
  const name = screen.getByLabelText("Name for Alice");
  await waitFor(() => expect(name).toHaveFocus());
  const describedBy = name.getAttribute("aria-describedby");
  expect(describedBy).toBeTruthy();
  expect(
    describedBy
      ?.split(" ")
      .map((id) => document.getElementById(id)?.textContent?.trim())
      .filter(Boolean).length,
  ).toBeGreaterThan(0);
  expect(mocks.update).not.toHaveBeenCalled();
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

it("maps a server refusal while editing without closing the edit row", async () => {
  mocks.list.mockResolvedValue([admin]);
  mocks.update.mockRejectedValueOnce(
    Object.assign(
      new Error("You cannot disable or change the role of your own account"),
      { status: 400 },
    ),
  );
  render(<UsersPage />);
  await screen.findByRole("cell", { name: "admin@example.test" });

  fireEvent.click(screen.getByRole("button", { name: "Edit Admin" }));
  fireEvent.change(screen.getByLabelText("Name for Admin"), {
    target: { value: "Admin Two" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save Admin" }));

  expect(
    await screen.findByText(
      "You cannot disable or change the role of your own account",
    ),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Save Admin" }),
  ).toBeInTheDocument();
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
