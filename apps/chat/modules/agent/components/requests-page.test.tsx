// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { JobRequest } from "@xone/contracts/job-request";
import { BaseProviders } from "@xone/ui/components/providers";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { RequestsPage } from "./requests-page";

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
Element.prototype.scrollIntoView = () => {};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me = "usr_00000000-0000-7000-8000-000000000001";
const now = "2026-01-01T00:00:00.000Z";

const rejected = JobRequest.Info.parse({
  id: "job_00000000-0000-7000-8000-000000000001",
  requesterID: me,
  requesterName: "Ada",
  contactName: "Bob",
  state: "rejected",
  description: {
    name: "Invoice clerk",
    purpose: "Check invoices.",
    inScope: ["Match"],
    outOfScope: ["Pay"],
    systems: ["Billing"],
    limits: "None",
    contactID: me,
    measures: ["a", "b", "c"],
  },
  agentID: null,
  riskTier: null,
  permissions: null,
  note: "We already have one.",
  reviewerID: me,
  createdAt: now,
  decidedAt: now,
});

it("shows my request with its state and reason, and sends a job description", async () => {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      if (url.pathname === "/api/auth/me")
        return Response.json({
          id: me,
          email: "ada@example.test",
          name: "Ada",
          role: "contributor",
          installRole: "contributor",
          workspaces: [],
          disabled: false,
          createdAt: now,
          updatedAt: now,
        });
      if (url.pathname === "/api/agent-record-people")
        return Response.json([{ id: me, name: "Ada" }]);
      if (url.pathname === "/api/promotions") return Response.json([]);
      if (url.pathname === "/api/agent-requests" && init?.method === "POST") {
        sent.push(JSON.parse(String(init.body)));
        return Response.json(rejected, { status: 201 });
      }
      return Response.json([rejected]);
    },
  );
  render(
    <NextIntlClientProvider locale="en" messages={en}>
      <BaseProviders>
        <RequestsPage />
      </BaseProviders>
    </NextIntlClientProvider>,
  );
  await screen.findByText("Reason: We already have one.");
  expect(screen.getByText(en.Requests.states.rejected)).toBeTruthy();

  const form = en.Requests.form;
  const fill = (label: string, value: string) =>
    fireEvent.change(
      screen.getByRole("textbox", { name: new RegExp(`^${label}`) }),
      { target: { value } },
    );
  fill(form.name, "Clerk");
  fill(form.purpose, "Check invoices.");
  fill(form.inScope, "Match");
  fill(form.outOfScope, "Pay");
  fill(form.systems, "Billing");
  fill(form.limits, "None");
  fill(form.measures, "a\nb\nc");
  const contact = screen.getByRole("combobox", { name: new RegExp(form.contactID) });
  fireEvent.focus(contact);
  fireEvent.click(contact);
  fireEvent.change(contact, { target: { value: "Ad" } });
  fireEvent.click(await screen.findByText("Ada", { selector: "[role=option] *, [role=option]" }));
  fireEvent.click(screen.getByRole("button", { name: en.Requests.send }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({
    name: "Clerk",
    measures: ["a", "b", "c"],
    contactID: me,
  });
});
