// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { Inbox } from "@xone/contracts/inbox";
import { BaseProviders } from "@xone/ui/components/providers";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { suggestions } from "./lib";
import { Suggestions, SuggestionsSetting } from "./suggestions";

const me = vi.hoisted(() => vi.fn(async () => ({ id: "usr_1" })));
const inbox = vi.hoisted(() => vi.fn());
const memory = vi.hoisted(() => vi.fn());
vi.mock("../auth/client", () => ({
  client: { auth: { me }, inbox: { list: inbox }, memory: { list: memory } },
}));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
});
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.clearAllMocks();
});

const now = Date.parse("2027-01-01T12:00:00.000Z");
const item = (fields: Partial<Inbox.Info>) =>
  ({
    kind: "approval",
    sourceKind: "approval",
    createdAt: "2027-01-01T00:00:00.000Z",
    ...fields,
  }) as Inbox.Info;

const show = (node: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <BaseProviders>{node}</BaseProviders>
    </NextIntlClientProvider>,
  );

it("points out only what is open, unread or about to expire", () => {
  expect(
    suggestions(
      [
        item({ expiresAt: "2027-01-01T20:00:00.000Z" }),
        item({ expiresAt: "2027-01-05T00:00:00.000Z" }),
        item({ expiresAt: "2027-01-01T11:00:00.000Z" }),
        item({ kind: "result", sourceKind: "run" }),
        item({
          kind: "result",
          sourceKind: "run",
          readAt: "2027-01-01T01:00:00.000Z",
        }),
      ],
      [{ status: "active" }, { status: "pending" }],
      now,
    ),
  ).toEqual([
    { kind: "expiring", count: 1 },
    { kind: "results", count: 1 },
    { kind: "memory", count: 1 },
  ]);
});

it("reads nothing and shows nothing until the person turns it on", async () => {
  show(<Suggestions onOpenMemory={() => {}} />);
  await vi.waitFor(() => expect(me).toHaveBeenCalled());
  expect(inbox).not.toHaveBeenCalled();
  expect(memory).not.toHaveBeenCalled();
  expect(screen.queryByRole("complementary")).toBeNull();
});

it("shows suggestions once turned on", async () => {
  show(<SuggestionsSetting />);
  const toggle = screen.getByRole("switch") as HTMLInputElement;
  await vi.waitFor(() => expect(toggle.disabled).toBe(false));
  expect(toggle.checked).toBe(false);
  fireEvent.click(toggle);
  cleanup();

  inbox.mockResolvedValue({
    items: [item({ kind: "result", sourceKind: "run" })],
    total: 1,
  });
  memory.mockResolvedValue([{ status: "pending" }]);
  const open = vi.fn();
  show(<Suggestions onOpenMemory={open} />);
  expect(
    (
      await screen.findByRole("link", {
        name: "1 finished result you have not read",
      })
    ).getAttribute("href"),
  ).toBe("/inbox");
  fireEvent.click(
    screen.getByRole("button", { name: "1 memory suggestion to review" }),
  );
  expect(open).toHaveBeenCalled();
});
