// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { TeamView } from "@xone/contracts/team-view";
import { BaseProviders } from "@xone/ui/components/providers";
import { mergeMessages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { TeamPage } from "./team-page";

const led = vi.hoisted(() => vi.fn());
const get = vi.hoisted(() => vi.fn());
vi.mock("@/modules/auth/client", () => ({
  client: { teamView: { led, get, review: vi.fn() } },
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

const measures = {
  runs: 4,
  completed: 0.75,
  people: 2,
  toolErrors: null,
  averageSeconds: 3,
};

it("shows a lead the agents, exceptions and measures", async () => {
  led.mockResolvedValue({ teams: [{ id: "team_1", name: "Payables" }] });
  get.mockResolvedValue({
    team: { id: "team_1", name: "Payables" },
    month: "2027-01",
    agents: [
      {
        id: "agt_1",
        name: "helper",
        ownerName: "Ada",
        state: "paused",
        month: measures,
        previous: measures,
      },
    ],
    exceptions: [{ kind: "failure", name: "helper", count: 2 }],
    review: null,
  } as unknown as TeamView.Overview);
  render(
    <NextIntlClientProvider
      locale="en"
      timeZone="UTC"
      messages={mergeMessages(sharedEn, en) as AbstractIntlMessages}
    >
      <BaseProviders>
        <TeamPage />
      </BaseProviders>
    </NextIntlClientProvider>,
  );
  expect(await screen.findByText("Failures")).toBeTruthy();
  expect(screen.getByText("Paused")).toBeTruthy();
  expect(screen.getByText("75%")).toBeTruthy();
  expect(screen.getByText("Not reviewed yet")).toBeTruthy();
});
