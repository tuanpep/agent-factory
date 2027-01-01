import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { UserCreatePage, UserEditPage } from "./user-form-page";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  invite: vi.fn(),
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
      invite: (...args: unknown[]) => mocks.invite(...args),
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
  mocks.invite.mockReset();
  mocks.update.mockReset();
  mocks.push.mockReset();
});

afterEach(() => {
  clearClientCache();
  Reflect.deleteProperty(navigator, "clipboard");
});

it("invites a user without a password and copies the link", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  mocks.invite.mockResolvedValue({
    user: {
      ...alice,
      id: "usr_01900000-0000-7000-8000-000000000003",
      email: "bob@example.test",
      name: "Bob",
    },
    link: "http://localhost/accept-invite?token=raw-token",
    expiresAt: STAMP,
  });
  render(<UserCreatePage />);

  expect(screen.queryByLabelText(/^Password/)).toBeNull();
  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: " bob@example.test " },
  });
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: " Bob " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));

  await waitFor(() =>
    expect(mocks.invite).toHaveBeenCalledWith({
      email: "bob@example.test",
      name: "Bob",
      role: "contributor",
    }),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Invite link ready for Bob.",
  );
  expect(
    screen.getByText("http://localhost/accept-invite?token=raw-token"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Copy invite link" }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      "http://localhost/accept-invite?token=raw-token",
    ),
  );
  expect(
    await screen.findByRole("button", { name: "Copied" }),
  ).toBeInTheDocument();
  expect(mocks.push).not.toHaveBeenCalled();
});

it("validates create fields before calling the server", async () => {
  render(<UserCreatePage />);

  fireEvent.change(screen.getByLabelText(/^Email/), {
    target: { value: "bob@example.test" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create user" }));

  await waitFor(() =>
    expect(screen.getByRole("alert")).toHaveTextContent("Fix these issues"),
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Name");
  expect(mocks.invite).not.toHaveBeenCalled();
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
      approver: false,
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
    "/admin/users",
  );
});
