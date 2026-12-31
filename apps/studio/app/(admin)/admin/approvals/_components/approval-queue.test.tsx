import type { Approval } from "@xone/contracts/approval";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuthProvider } from "@/app/_components/auth/auth-context";
import { clearClientCache } from "@/app/_lib/use-request";
import { ApprovalQueue } from "./approval-queue";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  replace: vi.fn(),
  search: "",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/approvals",
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    approval: {
      list: (...args: unknown[]) => mocks.list(...args),
      approve: (...args: unknown[]) => mocks.approve(...args),
      reject: (...args: unknown[]) => mocks.reject(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const pending: Approval.Item = {
  id: "tbr_01900000-0000-7000-8000-000000000001",
  kind: "toolbox",
  subjectID: "tbx_01900000-0000-7000-8000-000000000001",
  subjectName: "orders",
  version: 2,
  hash: "a".repeat(64),
  submitterID: "usr_01900000-0000-7000-8000-000000000002",
  submitterName: "Alice",
  state: "pending",
  note: null,
  decisionNote: null,
  reviewerID: null,
  reviewerName: null,
  publishedVersion: null,
  createdAt: STAMP,
  decidedAt: null,
};

const admin = {
  id: "usr_01900000-0000-7000-8000-000000000001",
  email: "admin@example.test",
  name: "Admin",
  role: "admin" as const,
  approver: true,
  disabled: false,
  createdAt: STAMP,
  updatedAt: STAMP,
  installRole: "admin" as const,
  workspaces: [],
};

beforeEach(() => {
  clearClientCache();
  mocks.list.mockReset().mockResolvedValue([pending]);
  mocks.approve
    .mockReset()
    .mockResolvedValue({ ...pending, state: "approved" });
  mocks.reject.mockReset();
  mocks.replace.mockReset();
  mocks.search = "";
});

afterEach(() => {
  clearClientCache();
});

it("lists an open review and approves it from the queue", async () => {
  render(
    <AuthProvider value={{ user: admin, logout: vi.fn() }}>
      <ApprovalQueue />
    </AuthProvider>,
  );
  expect(await screen.findByText("orders")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Approve orders" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Approve review" }),
  );
  await waitFor(() =>
    expect(mocks.approve).toHaveBeenCalledWith(pending.id, {}),
  );
});
