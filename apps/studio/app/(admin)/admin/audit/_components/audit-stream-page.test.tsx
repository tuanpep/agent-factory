import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AuditStreamPage } from "./audit-stream-page";

const mocks = vi.hoisted(() => ({ stream: vi.fn() }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => "/admin/audit/stream",
}));

vi.mock("@/app/_lib/client", () => ({
  client: { audit: { stream: (query: unknown) => mocks.stream(query) } },
}));

const record = {
  seq: 7,
  time: "2027-01-01T00:00:00.000Z",
  category: "write",
  action: "write.succeeded",
  actor: "usr_a",
  account: "usr_a",
  target: "tickets_create_ticket",
  result: "ok",
  runID: "run_a",
  detail: {},
};

beforeEach(() => {
  mocks.stream
    .mockReset()
    .mockResolvedValue({ version: 1, items: [record], next: null });
});

it("searches with the filters given and follows one run", async () => {
  render(<AuditStreamPage />);
  fireEvent.change(screen.getByLabelText("Person"), {
    target: { value: "usr_a" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Search" }));
  await screen.findByText("tickets_create_ticket");
  expect(mocks.stream).toHaveBeenCalledWith({ actor: "usr_a" });
  fireEvent.click(screen.getByRole("button", { name: "run_a" }));
  await waitFor(() =>
    expect(mocks.stream).toHaveBeenLastCalledWith({ runID: "run_a" }),
  );
});
