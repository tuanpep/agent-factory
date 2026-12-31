// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { Run } from "@xone/contracts/run";
import { BaseProviders } from "@xone/ui/components/providers";
import { mergeMessages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import { RUNS } from "@xone/ui/testing/runs";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { fromInfo } from "../lib/run-state";
import { AiDisclosure, AiGeneratedMark } from "./ai-disclosure";
import { RunCard } from "./run-card";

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

function wrap(node: ReactNode) {
  return render(
    <BaseProviders>
      <NextIntlClientProvider locale="en" messages={messages}>
        {node}
      </NextIntlClientProvider>
    </BaseProviders>,
  );
}

it("shows that Chat replies come from an AI agent", () => {
  wrap(<AiDisclosure />);
  expect(screen.getByRole("note").textContent).toBe(en.Agent.aiDisclosure);
});

it("marks a generated reply", () => {
  wrap(<AiGeneratedMark />);
  expect(screen.getByText(en.Agent.aiGenerated)).toBeTruthy();
});

it("marks the agent reply on a run card", () => {
  const info = Run.Info.parse(
    RUNS[Object.keys(RUNS)[0] as keyof typeof RUNS].run,
  );
  wrap(
    <RunCard
      run={fromInfo(info)}
      delegated={[]}
      latest
      onReply={async () => undefined}
      onAnswer={async () => undefined}
      stop={{ stopping: false, error: null, onStop: () => {} }}
      reconnecting={false}
      onRetryArtifacts={async () => {}}
      onOpenActivity={() => {}}
    />,
  );
  expect(screen.getByText(en.Agent.aiGenerated)).toBeTruthy();
}, 20_000);
