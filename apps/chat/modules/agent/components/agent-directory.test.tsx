// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AgentDirectory } from "@xone/contracts/agent-directory";
import { BaseProviders } from "@xone/ui/components/providers";
import { mergeMessages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { AgentDirectoryPage } from "./agent-directory";

const directory = vi.hoisted(() => vi.fn());
vi.mock("@/modules/auth/client", () => ({
  client: {
    agent: {
      directory,
      personalRights: () => Promise.resolve({ create: false }),
    },
    personalAgent: { list: () => Promise.resolve([]) },
  },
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
afterEach(cleanup);

const card = (index: number): AgentDirectory.Card => ({
  id: `agt_${index}` as AgentDirectory.Card["id"],
  name: `helper-${String(index).padStart(3, "0")}`,
  purpose: index === 299 ? "Reconcile the ledger." : "Help with questions.",
  description: "",
  ownerName: "Ada",
  lastReviewedAt: null,
  category: "General",
  reads: [],
  changes: [],
  connections: [],
  examples: [],
  actsAs: "user",
  featured: false,
  accessNote: null,
  usable: true,
  openRequestID: null,
  canRequest: false,
});

it("draws several hundred agents a page at a time and searches all of them", async () => {
  directory.mockResolvedValue(Array.from({ length: 300 }, (_, i) => card(i)));
  render(
    <BaseProviders>
      <NextIntlClientProvider
        locale="en"
        messages={mergeMessages(sharedEn, en) as AbstractIntlMessages}
      >
        <AgentDirectoryPage />
      </NextIntlClientProvider>
    </BaseProviders>,
  );
  await screen.findByText("helper-000");
  const drawn = () => screen.queryAllByText(/^helper-\d{3}$/).length;
  expect(drawn()).toBe(50);
  fireEvent.click(screen.getByRole("button", { name: "Show more" }));
  expect(drawn()).toBe(100);
  fireEvent.change(screen.getByRole("textbox", { name: en.Directory.search }), {
    target: { value: "ledger" },
  });
  expect(screen.getByText("helper-299")).toBeTruthy();
  expect(drawn()).toBe(1);
  expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
}, 30_000);
