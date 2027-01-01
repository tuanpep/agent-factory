// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { Client } from "@xone/contracts/client";
import { TaskList } from "@xone/contracts/task-list";
import { BaseProviders } from "@xone/ui/components/providers";
import { mergeMessages } from "@xone/ui/i18n/messages";
import sharedEn from "@xone/ui/messages/en.json";
import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import en from "@/messages/en.json";
import { TaskPanel } from "./task-panel";

const mocks = vi.hoisted(() => ({ tasks: vi.fn(), saveTasks: vi.fn() }));
vi.mock("@/modules/auth/client", () => ({ client: { session: mocks } }));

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

const messages = mergeMessages(sharedEn, en) as AbstractIntlMessages;

const list = (input: Partial<TaskList.Info> = {}) =>
  TaskList.Info.parse({
    ...TaskList.empty(),
    revision: 1,
    objective: "Plan the trip",
    items: [{ text: "Book <b>flights</b>", status: "open" }],
    ...input,
  });

/** What the server holds, with its revision rule. */
let stored: TaskList.Info;

beforeEach(() => {
  stored = list();
  mocks.tasks.mockReset().mockImplementation(async () => stored);
  mocks.saveTasks
    .mockReset()
    .mockImplementation(async (_: string, input: TaskList.EditInput) => {
      if (input.revision !== stored.revision)
        throw new Client.Error(409, "Changed", [], stored);
      stored = list({ ...input, revision: input.revision + 1 });
      return stored;
    });
});
afterEach(cleanup);

const tree = (live?: TaskList.Info) => (
  <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
    <BaseProviders>
      <TaskPanel sessionID="ses_1" live={live} refresh={0} />
    </BaseProviders>
  </NextIntlClientProvider>
);

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByRole("textbox", { name: label }), {
    target: { value },
  });

it("shows the stored list as plain text and follows a newer one from a run", async () => {
  const view = render(tree());
  expect(await screen.findByText("Book <b>flights</b>")).toBeTruthy();

  view.rerender(
    tree(list({ revision: 2, items: [{ text: "Pack", status: "doing" }] })),
  );
  expect(screen.getByText("Pack")).toBeTruthy();
  expect(screen.queryByText("Book <b>flights</b>")).toBeNull();
});

it("shows nothing for a conversation without a list", async () => {
  stored = TaskList.empty();
  render(tree());
  await waitFor(() => expect(mocks.tasks).toHaveBeenCalled());
  expect(screen.queryByRole("region", { name: "Task list" })).toBeNull();
});

it("keeps what was typed when the list changed, until the person chooses", async () => {
  render(tree());
  fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
  await screen.findByRole("dialog");
  type("Task 1", "Book trains");
  stored = list({
    revision: 5,
    items: [{ text: "Agent's task", status: "done" }],
  });

  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  const alert = await screen.findByRole("alert");
  expect(within(alert).getByText("Agent's task")).toBeTruthy();
  expect(
    screen.getByRole<HTMLInputElement>("textbox", { name: "Task 1" }).value,
  ).toBe("Book trains");

  fireEvent.click(
    within(alert).getByRole("button", { name: "Replace it with mine" }),
  );
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(mocks.saveTasks).toHaveBeenLastCalledWith("ses_1", {
    objective: "Plan the trip",
    items: [{ text: "Book trains", status: "open" }],
    revision: 5,
  });
  expect(await screen.findByText("Book trains")).toBeTruthy();
});

it("asks again before clearing a list that changed", async () => {
  render(tree());
  fireEvent.click(await screen.findByRole("button", { name: "Clear" }));
  const dialog = await screen.findByRole("dialog");
  stored = list({ revision: 3, items: [{ text: "New", status: "open" }] });

  fireEvent.click(within(dialog).getByRole("button", { name: "Clear list" }));
  expect(await within(dialog).findByText("New")).toBeTruthy();
  expect(stored.items).toHaveLength(1);

  fireEvent.click(within(dialog).getByRole("button", { name: "Clear list" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(stored.items).toHaveLength(0);
  expect(screen.queryByRole("region", { name: "Task list" })).toBeNull();
});
