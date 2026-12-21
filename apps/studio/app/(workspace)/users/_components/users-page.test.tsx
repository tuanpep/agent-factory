import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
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
  resetLink: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    user: {
      list: (...args: unknown[]) => mocks.list(...args),
      resetLink: (...args: unknown[]) => mocks.resetLink(...args),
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
};

beforeEach(() => {
  clearClientCache();
  navigation.search = "";
  navigation.replace.mockReset();
  mocks.list.mockReset();
  mocks.resetLink.mockReset();
});

afterEach(() => {
  clearClientCache();
  Reflect.deleteProperty(navigator, "clipboard");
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
    await screen.findByRole("link", { name: "Alice", exact: true }),
  ).toBeInTheDocument();
  expect(screen.queryByRole("link", { name: "Admin", exact: true })).toBeNull();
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

it("issues a one-time reset link from the row action and copies it", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  mocks.list.mockResolvedValue([admin, alice]);
  mocks.resetLink.mockResolvedValue({
    user: alice,
    link: "http://localhost/reset-password?token=raw-token",
    expiresAt: STAMP,
  });
  render(<UsersPage />);
  await screen.findByRole("link", { name: "Alice", exact: true });

  fireEvent.click(
    screen.getByRole("button", { name: "Reset password for Alice" }),
  );
  await waitFor(() => expect(mocks.resetLink).toHaveBeenCalledWith(ALICE_ID));
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Reset link for Alice.",
  );
  expect(
    screen.getByText("http://localhost/reset-password?token=raw-token"),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Copy reset link" }));
  await waitFor(() =>
    expect(writeText).toHaveBeenCalledWith(
      "http://localhost/reset-password?token=raw-token",
    ),
  );
  expect(
    await screen.findByRole("button", { name: "Copied" }),
  ).toBeInTheDocument();
});
