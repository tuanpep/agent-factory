// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { Event } from "@xone/contracts/event";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { Run } from "@xone/contracts/run";
import type { Wait } from "@xone/contracts/wait";
import { BaseProviders } from "@xone/ui/components/providers";
import { mergeMessages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import { RUNS } from "@xone/ui/testing/runs";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import type { OnReply } from "../lib/reply";
import { fromInfo, type RunView } from "../lib/run-state";
import { RunApprovals } from "./run-approvals";

const settled = vi.hoisted(() => vi.fn());
vi.mock("@/modules/auth/client", () => ({ client: { wait: { settled } } }));

Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: vi.fn().mockImplementation(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })),
});
beforeEach(() => {
  settled.mockReset();
});
afterEach(cleanup);

const messages = mergeMessages(sharedEn, en) as AbstractIntlMessages;
const approved = {
  status: "resolved",
  decision: { action: "once", at: "2026-01-01T00:00:00.000Z" },
} as Wait.Info;

/** A recorded run as it stood when it asked for approval. */
function asking(): RunView {
  const info = Run.Info.parse(RUNS.deniedTicket.run);
  const events = RUNS.deniedTicket.events as Event.Info[];
  const index = events.findIndex((event) => event.type === "permission.asked");
  return events
    .slice(0, index + 1)
    .reduce(
      (view, event) => RunTimeline.apply(view, event),
      fromInfo({ ...info, status: "running", answer: null, finishedAt: null }),
    );
}

function prompt(onReply: OnReply = async () => {}) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <BaseProviders>
        <RunApprovals
          run={asking()}
          onReply={onReply}
          onAnswer={async () => {}}
        />
      </BaseProviders>
    </NextIntlClientProvider>,
  );
}

it("shows the saved decision instead of controls for a request already closed", async () => {
  settled.mockResolvedValue(approved);
  prompt();

  expect((await screen.findByText(/already closed/)).textContent).toContain(
    "Allowed once.",
  );
  expect(screen.queryByRole("button", { name: "Allow once" })).toBeNull();
});

it("replaces stale controls with the decision a refused reply finds", async () => {
  settled.mockResolvedValue(undefined);
  const onReply = vi.fn(async () => ({
    ...approved,
    status: "expired" as const,
    decision: undefined,
  }));
  prompt(onReply);

  fireEvent.click(screen.getByRole("button", { name: "Allow once" }));

  expect((await screen.findByText(/already closed/)).textContent).toContain(
    "Nobody answered in time.",
  );
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: "Decline" })).toBeNull(),
  );
  expect(onReply).toHaveBeenCalledOnce();
});
