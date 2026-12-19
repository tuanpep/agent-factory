import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { UserCreatePage, UserEditPage } from "./user-form-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    user: {
      list: (...args: unknown[]) => mocks.list(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      update: (...args: unknown[]) => mocks.update(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000002";

const alice = {
  id: ALICE_ID,
  email: "alice@example.test",
  name: "Alice",
  role: "contributor",
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
};

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset();
  mocks.create.mockReset();
  mocks.update.mockReset();
  mocks.push.mockReset();
});

afterEach(() => clearClientCache());

it("creates a user, clears the password and returns to the list", async () => {
  mocks.create.mockResolvedValue({
    ...alice,
    id: "usr_01900000-0000-7000-8000-000000000003",
    email: "bob@example.test",
    name: "Bob",
  });
  render(<UserCreatePage />);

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
  await waitFor(() => expect(mocks.push).toHaveBeenCalledWith("/users"));
  expect(screen.queryByDisplayValue("correct-horse-12")).toBeNull();
});

it("validates create fields before calling the server", async () => {
  render(<UserCreatePage />);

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

it("edits a user loaded from the list and saves changed fields", async () => {
  mocks.list.mockResolvedValue([alice]);
  mocks.update.mockResolvedValue({ ...alice, name: "Alice B", disabled: true });
  render(<UserEditPage id={ALICE_ID} />);

  expect(
    await screen.findByRole("heading", { name: "Alice" }),
  ).toBeInTheDocument();
  const save = screen.getByRole("button", { name: "Save" });
  expect(save).toBeDisabled();
  expect(
    screen.getByText(
      "Disabling signs the user out everywhere and revokes active sessions.",
    ),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "Alice B" },
  });
  expect(save).toBeEnabled();
  fireEvent.click(screen.getByRole("switch", { name: /^Disabled/ }));
  fireEvent.click(save);

  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith(ALICE_ID, {
      name: "Alice B",
      role: "contributor",
      disabled: true,
    }),
  );
});

it("maps a server refusal while editing", async () => {
  mocks.list.mockResolvedValue([alice]);
  mocks.update.mockRejectedValueOnce(
    Object.assign(
      new Error("You cannot disable or change the role of your own account"),
      { status: 400 },
    ),
  );
  render(<UserEditPage id={ALICE_ID} />);
  await screen.findByRole("heading", { name: "Alice" });

  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "Alice Two" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(
    await screen.findAllByText(
      "You cannot disable or change the role of your own account",
    ),
  ).not.toHaveLength(0);
});

it("shows not-found when the user id is missing from the list", async () => {
  mocks.list.mockResolvedValue([alice]);
  render(<UserEditPage id="usr_01900000-0000-7000-8000-000000000099" />);

  expect(
    await screen.findByRole("heading", { name: "User not found" }),
  ).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Back to users" })).toHaveAttribute(
    "href",
    "/users",
  );
});
