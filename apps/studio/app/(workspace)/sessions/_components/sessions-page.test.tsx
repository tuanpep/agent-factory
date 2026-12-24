import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { SessionsPage } from "./sessions-page";

const mocks = vi.hoisted(() => ({
  sessions: vi.fn(),
  revokeSession: vi.fn(),
  revokeOtherSessions: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    auth: {
      sessions: (...args: unknown[]) => mocks.sessions(...args),
      revokeSession: (...args: unknown[]) => mocks.revokeSession(...args),
      revokeOtherSessions: (...args: unknown[]) =>
        mocks.revokeOtherSessions(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const LATER = "2026-01-02T00:00:00.000Z";

const current = {
  id: "sid_current",
  createdAt: STAMP,
  lastSeenAt: STAMP,
  expiresAt: LATER,
  idleExpiresAt: LATER,
  ip: "127.0.0.1",
  userAgent: "Chrome on Linux",
  current: true,
};

const other = {
  id: "sid_other",
  createdAt: STAMP,
  lastSeenAt: STAMP,
  expiresAt: LATER,
  idleExpiresAt: LATER,
  ip: null,
  userAgent: null,
  current: false,
};

beforeEach(() => {
  clearClientCache();
  mocks.sessions.mockReset();
  mocks.revokeSession.mockReset();
  mocks.revokeOtherSessions.mockReset();
});

afterEach(() => clearClientCache());

it("lists active sessions, marks the current one and revokes another", async () => {
  mocks.sessions.mockResolvedValue([current, other]);
  mocks.revokeSession.mockResolvedValue(undefined);
  render(<SessionsPage />);

  expect(await screen.findByText("Chrome on Linux")).toBeInTheDocument();
  expect(screen.getByText("Current session")).toBeInTheDocument();
  expect(screen.getAllByText("Unknown").length).toBeGreaterThan(0);
  expect(
    screen.queryByRole("button", {
      name: "Revoke session for Chrome on Linux",
    }),
  ).toBeNull();

  fireEvent.click(
    screen.getByRole("button", { name: "Revoke session for Unknown" }),
  );
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Revoke session" }),
  );

  await waitFor(() =>
    expect(mocks.revokeSession).toHaveBeenCalledWith("sid_other"),
  );
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Revoked session.",
  );
  await waitFor(() =>
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
  );
});

it("signs out every other session after confirmation", async () => {
  mocks.sessions.mockResolvedValue([current, other]);
  mocks.revokeOtherSessions.mockResolvedValue(undefined);
  render(<SessionsPage />);
  await screen.findByText("Chrome on Linux");

  fireEvent.click(
    screen.getByRole("button", { name: "Sign out everywhere else" }),
  );
  const dialog = await screen.findByRole("dialog");
  expect(dialog).toHaveTextContent("1 other session will be signed out.");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Sign out everywhere else" }),
  );

  await waitFor(() => expect(mocks.revokeOtherSessions).toHaveBeenCalled());
  expect(await screen.findByRole("status")).toHaveTextContent(
    "Signed out of every other session.",
  );
});

it("disables sign out everywhere else when only the current session exists", async () => {
  mocks.sessions.mockResolvedValue([current]);
  render(<SessionsPage />);
  await screen.findByText("Chrome on Linux");

  expect(
    screen.getByRole("button", { name: "Sign out everywhere else" }),
  ).toBeDisabled();
});

it("keeps the revoke dialog open and reports a failure", async () => {
  mocks.sessions.mockResolvedValue([current, other]);
  mocks.revokeSession.mockRejectedValue(new Error("Session already gone"));
  render(<SessionsPage />);
  await screen.findByText("Chrome on Linux");

  fireEvent.click(
    screen.getByRole("button", { name: "Revoke session for Unknown" }),
  );
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(
    within(dialog).getByRole("button", { name: "Revoke session" }),
  );

  expect(
    await within(dialog).findByText("Session already gone"),
  ).toBeInTheDocument();
  expect(screen.getByRole("dialog")).toBeInTheDocument();
});

it("renders Vietnamese copy in the vi locale", async () => {
  mocks.sessions.mockResolvedValue([current, other]);
  render(<SessionsPage />, { locale: "vi" });
  expect(
    screen.getByRole("heading", { name: "Cài đặt tài khoản" }),
  ).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Đăng xuất khỏi mọi nơi khác" }),
  ).toBeInTheDocument();
  await screen.findByText("Chrome on Linux");
});
