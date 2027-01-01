// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { BaseProviders } from "@xone/ui/components/providers";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { client } from "@/modules/auth/client";
import { ShareExample } from "./share-example";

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

it("shows the cleaned text and shares the edited text only on agreement", async () => {
  vi.spyOn(client.run, "exampleDraft").mockResolvedValue({
    task: "Call me at ***",
    answer: "Done",
    rating: "down",
  });
  const share = vi
    .spyOn(client.run, "shareExample")
    .mockResolvedValue({} as never);
  render(
    <BaseProviders>
      <NextIntlClientProvider locale="en" messages={en}>
        <ShareExample runID="run_1" />
      </NextIntlClientProvider>
    </BaseProviders>,
  );

  fireEvent.click(screen.getByRole("button", { name: en.Agent.share.offer }));
  const task = await screen.findByDisplayValue("Call me at ***");
  expect(share).not.toHaveBeenCalled();
  fireEvent.change(task, { target: { value: "Call me" } });
  fireEvent.click(screen.getByRole("button", { name: en.Agent.share.agree }));
  await waitFor(() =>
    expect(share).toHaveBeenCalledWith("run_1", {
      task: "Call me",
      answer: "Done",
      consent: true,
    }),
  );
});
