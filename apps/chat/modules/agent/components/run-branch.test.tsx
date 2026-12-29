// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { Run } from "@xone/contracts/run";
import { BaseProviders } from "@xone/ui/components/providers";
import { mergeMessages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import { RUNS } from "@xone/ui/testing/runs";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { fromInfo } from "../lib/run-state";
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

// No race: CPU-bound render and role queries, about 0.5 s idle and up to 5 s on a loaded machine.
const SLOW_RENDER = 20_000;

it(
  "sends an edited message or asks for the answer again",
  async () => {
    const onBranch = vi.fn(async () => undefined);
    const info = Run.Info.parse({
      ...RUNS[Object.keys(RUNS)[0] as keyof typeof RUNS].run,
      task: "Original",
    });
    render(
      <BaseProviders>
        <NextIntlClientProvider
          locale="en"
          messages={mergeMessages(sharedEn, en) as AbstractIntlMessages}
        >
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
            onBranch={onBranch}
          />
        </NextIntlClientProvider>
      </BaseProviders>,
    );

    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Regenerate answer" }),
      );
    });
    expect(onBranch).toHaveBeenLastCalledWith(undefined);

    fireEvent.click(screen.getByRole("button", { name: "Edit message" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Edit message" }), {
      target: { value: "Changed " },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    expect(onBranch).toHaveBeenLastCalledWith("Changed");
  },
  SLOW_RENDER,
);
