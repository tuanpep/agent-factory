// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Event } from "@xone/contracts/event";
import { Run } from "@xone/contracts/run";
import { BaseProviders } from "@xone/ui/components/providers";
import { mergeMessages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import {
  EXPECTED,
  RUNS,
  shownFacts,
  type RunName,
} from "@xone/ui/testing/runs";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { RunTimeline } from "@xone/contracts/run-timeline";
import { fromInfo, type RunView } from "../lib/run-state";
import { RunCard } from "./run-card";

const applyEvent = RunTimeline.apply;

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

const messages = mergeMessages(sharedEn, en) as AbstractIntlMessages;
const names = Object.keys(RUNS) as RunName[];

function recorded(name: RunName) {
  const info = Run.Info.parse(RUNS[name].run);
  const running = Run.Info.parse({
    ...info,
    status: "running",
    answer: null,
    finishedAt: null,
    output: undefined,
    warnings: undefined,
    citations: undefined,
    stopReason: undefined,
  });
  return {
    info,
    running,
    events: RUNS[name].events as Event.Streamed[],
    artifacts: RUNS[name].artifacts,
  };
}

function card(run: RunView, reconnecting = false) {
  return (
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <BaseProviders>
        <RunCard
          run={run}
          delegated={[]}
          latest
          onReply={async () => {}}
          onAnswer={async () => {}}
          stop={{ stopping: false, error: null, onStop: () => {} }}
          onOpenActivity={() => {}}
          onRetryArtifacts={async () => {}}
          reconnecting={reconnecting}
        />
      </BaseProviders>
    </NextIntlClientProvider>
  );
}

async function expectFacts(container: HTMLElement, name: RunName) {
  const { answer, error, files, ...facts } = EXPECTED[name];
  // Chat leaves a plain completed reply without a status line, as before.
  const plain =
    facts.status === "Completed" &&
    Object.keys(facts.result).length === 0 &&
    facts.warnings.length === 0;
  expect(shownFacts(container)).toEqual({
    ...facts,
    status: plain ? null : facts.status,
  });
  // Streamed text is paced out over a few frames after the final content arrives.
  if (answer)
    await waitFor(() =>
      expect(container.textContent?.split(answer)).toHaveLength(2),
    );
  const text = container.textContent ?? "";
  if (error) expect(text).toContain(error);
  expect(text).not.toContain('{"amount"');
  expect(
    [...container.querySelectorAll('[aria-label^="Download review"]')].map(
      (node) => node.getAttribute("aria-label"),
    ),
  ).toEqual(files.map((file) => `Download ${file}`));
  expect(text).not.toMatch(/draft/i);
}

describe.each(names)("%s", (name) => {
  const { info, running, events, artifacts } = recorded(name);
  const fold = (run: RunView, batch: Event.Streamed[]) =>
    batch.reduce(applyEvent, run);

  // Renders once per event, which can pass the default timeout on a loaded runner.
  it("shows the recorded facts while the events arrive", async () => {
    let run: RunView = { ...fromInfo(running), artifacts };
    const view = render(card(run));
    for (const event of events) {
      run = applyEvent(run, event);
      view.rerender(card(run));
    }
    await expectFacts(view.container, name);
  }, 30_000);

  it("shows them once after an overlapping replay", async () => {
    const stored = events.filter((event) => "seq" in event);
    const half = Math.ceil(stored.length / 2);
    const first = fold(
      { ...fromInfo(running), artifacts },
      stored.slice(0, half),
    );
    const resumed = fold(first, stored.slice(Math.max(0, half - 2)));
    // A stream replayed from the start, and a delta that arrives late, change nothing.
    const late = events.filter((event) => !("seq" in event));
    expect(fold(resumed, [...stored, ...late])).toEqual(resumed);
    await expectFacts(render(card(resumed)).container, name);
  });

  it("shows them after a reload", async () => {
    const run = fold(
      { ...fromInfo(info), artifacts },
      events.filter((event) => "seq" in event),
    );
    await expectFacts(render(card(run)).container, name);
  });
});

it("shows an older run without the new fields as before", () => {
  const { info } = recorded("refusal");
  const older = Run.Info.parse({
    ...info,
    status: "completed",
    stopReason: undefined,
  });
  const view = render(card(fromInfo(older)));
  expect(view.container.textContent).toContain(EXPECTED.refusal.answer);
  expect(shownFacts(view.container)).toEqual({
    status: null,
    result: {},
    warnings: [],
    issues: [],
    sources: [],
  });
});

it("asks about the edited call, not the one the model made", () => {
  const { running, events } = recorded("deniedTicket");
  const index = events.findIndex((event) => event.type === "permission.asked");
  const asked = events[index];
  if (asked?.type !== "permission.asked") throw new Error("No approval asked");
  const request = {
    ...asked.request,
    id: `${asked.request.id}-2`,
    arguments: '{"amount":43}',
    attempt: 2,
  };
  const edited: Event.Streamed[] = [
    ...events.slice(0, index + 1),
    {
      ...asked,
      seq: asked.seq + 1,
      type: "permission.replied" as const,
      requestID: asked.request.id,
      callID: asked.request.callID,
      reply: "once" as const,
      timedOut: false,
      invalidated: true,
    },
    { ...asked, seq: asked.seq + 2, request },
  ];
  render(card(edited.reduce<RunView>(applyEvent, fromInfo(running))));
  const prompt = screen.getByRole("group", {
    name: "Approval needed",
  }).textContent;
  expect(prompt).toContain("43");
  expect(prompt).not.toContain("42");
  expect(prompt).not.toContain('"amount"');
  expect(prompt).toContain("Nothing has been sent yet");
});

it("keeps a waiting approval on screen without a reconnecting notice", () => {
  const { running, events } = recorded("deniedTicket");
  const asked = events.findIndex((event) => event.type === "permission.asked");
  render(
    card(
      events.slice(0, asked + 1).reduce<RunView>(applyEvent, fromInfo(running)),
      true,
    ),
  );
  expect(screen.getByRole("group", { name: "Approval needed" })).toBeTruthy();
  expect(screen.queryByText(/Reconnecting/)).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit arguments" })).toBeNull();
  expect(screen.getByRole("button", { name: "Allow once" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Decline" })).toBeTruthy();
});
