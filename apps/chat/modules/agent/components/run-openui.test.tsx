// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Presentation } from "@xone/contracts/presentation";
import { BaseProviders } from "@xone/ui/components/providers";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DASHBOARD_SAMPLE, FORM_SAMPLE } from "../lib/openui-library";
import { RunOpenUI } from "./run-openui";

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

function show(
  document: string,
  fallback: string,
  onFollowUp?: (task: string) => void,
) {
  return render(
    <BaseProviders>
      <RunOpenUI
        presentation={{ ...Presentation.CHAT, document }}
        fallback={fallback}
        onFollowUp={onFollowUp}
      />
    </BaseProviders>,
  );
}

describe("RunOpenUI", () => {
  it("renders a known dashboard", async () => {
    show(DASHBOARD_SAMPLE, "Launch readiness fallback");
    expect(
      await screen.findByRole("heading", { name: "Launch readiness" }),
    ).toBeTruthy();
    expect(screen.getByRole("table")).toBeTruthy();
    expect(screen.queryByText("Launch readiness fallback")).toBeNull();
  });

  it("falls back to the text answer when the document is invalid", async () => {
    show(DASHBOARD_SAMPLE.slice(0, -1), "Plain fallback");
    await waitFor(() =>
      expect(screen.getByText("Plain fallback")).toBeTruthy(),
    );
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("sends form values as the next user message", async () => {
    const onFollowUp = vi.fn();
    show(FORM_SAMPLE, "Book a visit", onFollowUp);
    fireEvent.change(await screen.findByLabelText("Name"), {
      target: { value: "Ada" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));
    await waitFor(() => expect(onFollowUp).toHaveBeenCalled());
    expect(String(onFollowUp.mock.calls[0]?.[0])).toContain("Book this visit");
    expect(String(onFollowUp.mock.calls[0]?.[0])).toContain("Ada");
  });
});
