// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Memory } from "@xone/contracts/memory";
import { BaseProviders } from "@xone/ui/components/providers";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { MemoryPanel } from "./memory-panel";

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
  vi.unstubAllGlobals();
});

const t = en.Agent;

const entry = (input: Partial<Memory.Info> = {}) =>
  Memory.Info.parse({
    id: "mem_00000000-0000-7000-8000-000000000001",
    namespace: "user:usr_a",
    text: "Prefers window seats",
    kind: "preference",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...input,
  });

/**
 * The memory API at the HTTP boundary: it holds entries, and like the server
 * refuses a change made to an older revision with a 409 carrying the latest.
 */
function server(initial: Memory.Info) {
  const state = { entries: [initial] };
  const requests: { method: string; url: string; body?: unknown }[] = [];
  const stale = (current: Memory.Info) =>
    Response.json(
      {
        error: {
          code: "conflict",
          message: "This memory changed since it was read.",
          current,
        },
      },
      { status: 409 },
    );
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const method = init.method ?? "GET";
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    requests.push({ method, url, ...(body === undefined ? {} : { body }) });
    const [path, query] = url.split("?");
    const current = state.entries[0]!;
    if (path === "/api/memory/preferences")
      return Response.json({ optedOut: false });
    if (path === "/api/memory" && method === "GET")
      return Response.json(state.entries);
    if (path === "/api/memory" && method === "DELETE") {
      state.entries = [];
      return new Response(null, { status: 204 });
    }
    const expected = path!.endsWith("/approve")
      ? Number(new URLSearchParams(query).get("expectedRevision"))
      : body.expectedRevision;
    if (expected !== current.revision) return stale(current);
    const changes = { ...body };
    delete changes.expectedRevision;
    state.entries = [
      { ...current, ...changes, revision: current.revision + 1 },
    ];
    return Response.json(state.entries[0]);
  });
  return {
    requests,
    writes: () => requests.filter((request) => request.method !== "GET"),
    /** Another screen changes the entry. */
    elsewhere(input: Partial<Memory.Info>) {
      state.entries = [
        { ...state.entries[0]!, ...input, revision: initial.revision + 1 },
      ];
    },
  };
}

async function open(text = "Prefers window seats") {
  render(
    <NextIntlClientProvider locale="en" messages={en} timeZone="UTC">
      <BaseProviders>
        <MemoryPanel />
      </BaseProviders>
    </NextIntlClientProvider>,
  );
  await screen.findByText(text);
}

const click = (name: string, container: HTMLElement = document.body) =>
  fireEvent.click(within(container).getByRole("button", { name }));

async function edit() {
  click(t.memoryEdit);
  return screen.findByRole("dialog");
}

const textbox = (dialog: HTMLElement) =>
  within(dialog).getByRole("textbox", {
    name: t.memoryText,
  }) as HTMLTextAreaElement;

// No race: several full Mantine renders and role queries, about 0.7 s idle and over 5 s on a loaded machine.
const SLOW_RENDER = 20_000;

describe("memory panel", () => {
  it(
    "shows the latest entry after a stale edit instead of overwriting it",
    async () => {
      const api = server(entry());
      await open();
      const dialog = await edit();
      api.elsewhere({ text: "Prefers aisle seats" });
      fireEvent.change(textbox(dialog), {
        target: { value: "My stale draft" },
      });
      click(t.memorySave, dialog);

      await within(dialog).findByText(t.memoryConflict);
      expect(textbox(dialog).value).toBe("Prefers aisle seats");
      expect(api.writes()).toEqual([
        {
          method: "PATCH",
          url: `/api/memory/${entry().id}`,
          body: { text: "My stale draft", expectedRevision: 1 },
        },
      ]);

      // Saving again is made against the revision now on screen.
      fireEvent.change(textbox(dialog), { target: { value: "Prefers aisle" } });
      click(t.memorySave, dialog);
      await waitFor(() => expect(api.writes()).toHaveLength(2));
      expect(api.writes()[1]!.body).toEqual({
        text: "Prefers aisle",
        expectedRevision: 2,
      });
    },
    SLOW_RENDER,
  );

  it("reloads instead of approving text the user has not seen", async () => {
    const api = server(entry({ status: "pending" }));
    await open();
    api.elsewhere({ text: "Changed since it was listed" });
    click(t.memoryApprove);

    await screen.findByText("Changed since it was listed");
    expect(screen.getByText(t.memoryConflict)).toBeTruthy();
    expect(api.writes()).toEqual([
      {
        method: "POST",
        url: `/api/memory/${entry().id}/approve?expectedRevision=1`,
      },
    ]);
    // Still waiting for the user's approval of the new text.
    expect(screen.getByRole("button", { name: t.memoryApprove })).toBeTruthy();
  });

  it("sends the user's consent to share an entry", async () => {
    const api = server(entry());
    await open();
    const dialog = await edit();
    fireEvent.click(
      within(dialog).getByLabelText(t.memoryShareable, { exact: false }),
    );
    click(t.memorySave, dialog);

    await waitFor(() =>
      expect(api.writes().map((request) => request.body)).toEqual([
        { shareable: true, expectedRevision: 1 },
      ]),
    );
  });

  it("deletes everything only after the user confirms", async () => {
    const api = server(entry());
    await open();
    click(t.memoryPurgeAll);
    let dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(t.memoryPurgeAllBody)).toBeTruthy();
    click(t.memoryCancel, dialog);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.writes()).toEqual([]);

    click(t.memoryPurgeAll);
    dialog = await screen.findByRole("dialog");
    click(t.memoryPurge, dialog);
    await screen.findByText(t.noMemories);
    expect(api.writes()).toEqual([{ method: "DELETE", url: "/api/memory" }]);
  });
});
