import { AgUi } from "@xone/contracts/ag-ui";
import { AgentSpec } from "@xone/contracts/agent-spec";
import { Client } from "@xone/contracts/client";
import type { Event } from "@xone/contracts/event";
import { Run } from "@xone/contracts/run";
import { TaskList } from "@xone/contracts/task-list";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentTestPanel } from "./agent-test-panel";
import { useDraftSession } from "./use-draft-session";

vi.setConfig({ testTimeout: 60000 });

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  input: vi.fn(),
  cancel: vi.fn(),
  agUi: vi.fn(),
  draft: vi.fn(),
  sessionCreate: vi.fn(),
  sessionGet: vi.fn(),
  upload: vi.fn(),
  reply: vi.fn(),
  tasks: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    agent: { draft: (...args: unknown[]) => mocks.draft(...args) },
    permission: { reply: (...args: unknown[]) => mocks.reply(...args) },
    wait: { settled: async () => undefined },
    session: {
      create: (...args: unknown[]) => mocks.sessionCreate(...args),
      get: (...args: unknown[]) => mocks.sessionGet(...args),
      upload: (...args: unknown[]) => mocks.upload(...args),
      tasks: (...args: unknown[]) => mocks.tasks(...args),
    },
    run: {
      create: (...args: unknown[]) => mocks.create(...args),
      input: (...args: unknown[]) => mocks.input(...args),
      cancel: (...args: unknown[]) => mocks.cancel(...args),
      agUi: (...args: unknown[]) => mocks.agUi(...args),
      artifacts: async () => [],
    },
  },
}));

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const SESSION_ID = "ses_01900000-0000-7000-8000-000000000006";
const RUN_ID = "run_01900000-0000-7000-8000-000000000005";
const STAMP = "2026-01-01T00:00:00.000Z";
const STORAGE = `xone-studio-draft-session:${AGENT_ID}`;

const draftAt = (revision: number) => ({
  agentID: AGENT_ID,
  revision,
  hash: `hash-${revision}`,
  spec: AgentSpec.Input.parse({
    name: "orders-agent",
    description: "Handles orders.",
    prompt: "Help.",
  }),
});

const run = (patch: Partial<Run.Info> = {}) =>
  Run.Info.parse({
    id: RUN_ID,
    task: "Say hello",
    agentID: AGENT_ID,
    agent: "orders-agent",
    model: "gpt-4.1",
    parentRunID: null,
    sessionID: SESSION_ID,
    status: "completed",
    snapshot: {
      target: { kind: "draft", revision: 3, hash: "hash-3" },
      limits: { maxSteps: 5 },
    },
    createdAt: STAMP,
    finishedAt: STAMP,
    answer: "Draft answer.",
    steps: 1,
    toolCalls: 0,
    toolErrors: 0,
    usage: { input: 0, output: 0, total: 0 },
    ...patch,
  });

/** Sends stored events, then stays open, as the stream of a run that waits does. */
const waiting =
  (events: unknown[]) =>
  async (
    _runID: string,
    handlers: { onEvent: (frame: AgUi.Frame) => void },
  ) => {
    const stored = events.map(
      (event, index) =>
        ({
          runID: RUN_ID,
          seq: index + 1,
          time: STAMP,
          ...(event as object),
        }) as Event.Info,
    );
    AgUi.expand(
      run({ status: "running", finishedAt: null, answer: null }),
      stored,
    ).forEach(handlers.onEvent);
    await new Promise(() => {});
  };

function Harness({
  revision = 3,
  dirty = false,
  onReload,
}: {
  revision?: number;
  dirty?: boolean;
  onReload?: () => void;
}) {
  const session = useDraftSession({ agentID: AGENT_ID, revision, dirty });
  return <AgentTestPanel session={session} onReload={onReload} />;
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

const start = async (label = "Test") => {
  const button = await screen.findByRole("button", { name: label });
  await waitFor(() => expect(button).toBeEnabled());
  fireEvent.click(button);
};

beforeEach(() => {
  sessionStorage.clear();
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.draft.mockResolvedValue(draftAt(3));
  mocks.sessionCreate.mockResolvedValue({ id: SESSION_ID });
  mocks.sessionGet.mockResolvedValue({ runs: [] });
  mocks.agUi.mockResolvedValue(undefined);
  mocks.input.mockResolvedValue(undefined);
  mocks.cancel.mockResolvedValue(undefined);
  mocks.tasks.mockResolvedValue(TaskList.empty());
});

it("starts one run of the shown revision in a session bound to it", async () => {
  mocks.create.mockResolvedValue(run());
  mocks.sessionGet.mockResolvedValue({ runs: [run()] });
  render(<Harness />);

  type("Task", "  Say hello  ");
  await start();

  expect(await screen.findByText("Draft answer.")).toBeInTheDocument();
  expect(screen.getAllByText("Revision 3")).toHaveLength(2);
  expect(mocks.sessionCreate).toHaveBeenCalledExactlyOnceWith({
    agentID: AGENT_ID,
    title: "Draft test · revision 3",
  });
  expect(mocks.create).toHaveBeenCalledExactlyOnceWith({
    task: "Say hello",
    sessionID: SESSION_ID,
    agentID: AGENT_ID,
    draft: true,
    expectedDraftRevision: 3,
  });
});

it("does not start while there are unsaved edits", async () => {
  render(<Harness dirty />);
  type("Task", "Say hello");

  await waitFor(() => expect(mocks.draft).toHaveBeenCalled());
  expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add files" })).toBeDisabled();
  expect(screen.getByText("Save your changes to test them.")).toBeVisible();
});

it("offers a reload when another tab saved, and never resubmits", async () => {
  mocks.create.mockRejectedValue(
    new Client.Error(409, "expectedDraftRevision: changed", [
      { path: ["expectedDraftRevision"], message: "changed" },
    ]),
  );
  const onReload = vi.fn();
  render(<Harness onReload={onReload} />);
  type("Task", "Say hello");
  await waitFor(() => expect(mocks.draft).toHaveBeenCalled());
  mocks.draft.mockResolvedValue(draftAt(4));
  await start();

  expect(
    await screen.findByText(/Revision 4 was saved elsewhere/),
  ).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Reload draft" }));
  expect(onReload).toHaveBeenCalledOnce();
  expect(mocks.create).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Task")).toHaveValue("Say hello");
});

it("keeps showing the accepted revision, and needs a fresh session for another", async () => {
  mocks.create.mockResolvedValue(run());
  mocks.sessionGet.mockResolvedValue({ runs: [run()] });
  const view = render(<Harness />);
  type("Task", "Say hello");
  await start();
  await screen.findByText("Draft answer.");

  mocks.draft.mockResolvedValue(draftAt(4));
  view.rerender(<Harness revision={4} />);

  expect(
    await screen.findByText("This session tests an older revision"),
  ).toBeInTheDocument();
  expect(screen.getAllByText("Revision 3")).toHaveLength(2);
  expect(
    screen.getByText(/The editor now shows revision 4/),
  ).toBeInTheDocument();
  type("Follow-up", "Again");
  expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
  expect(mocks.create).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "Start a new session" }));
  expect(screen.queryByText("Draft answer.")).not.toBeInTheDocument();
  expect(screen.getByText("Revision 4")).toBeInTheDocument();
  expect(screen.getByLabelText("Task")).toHaveValue("Again");
});

it("uploads before submitting, with failure and retry", async () => {
  mocks.upload
    .mockRejectedValueOnce(new Client.Error(502, "storage is down"))
    .mockResolvedValue({ id: "art_1" });
  mocks.create.mockResolvedValue(run());
  render(<Harness />);
  await waitFor(() => expect(mocks.draft).toHaveBeenCalled());

  const file = new File(["a"], "orders.csv", { type: "text/csv" });
  fireEvent.change(screen.getByLabelText("Add files", { selector: "input" }), {
    target: { files: [file] },
  });

  expect(
    await screen.findByText("Upload failed: storage is down"),
  ).toBeInTheDocument();
  type("Task", "Read it");
  expect(screen.getByRole("button", { name: "Test" })).toBeDisabled();

  fireEvent.click(
    screen.getByRole("button", { name: "Try uploading orders.csv again" }),
  );
  await start();

  await waitFor(() => expect(mocks.create).toHaveBeenCalled());
  expect(mocks.create.mock.calls[0]?.[0]).toMatchObject({
    sessionID: SESSION_ID,
    attachments: ["art_1"],
  });
  expect(mocks.sessionCreate).toHaveBeenCalledOnce();
  expect(mocks.upload).toHaveBeenCalledTimes(2);
});

it("queues text for a running run and stops it", async () => {
  const running = run({ status: "running", finishedAt: null, answer: null });
  mocks.create.mockResolvedValue(running);
  mocks.sessionGet.mockResolvedValue({ runs: [running] });
  mocks.agUi.mockImplementation(waiting([]));
  render(<Harness />);
  type("Task", "Say hello");
  await start();

  await screen.findByRole("button", { name: "Stop run" });
  type("Follow-up", "Also this");
  await start("Send to this run");

  expect(await screen.findByText("Also this")).toBeInTheDocument();
  expect(mocks.input).toHaveBeenCalledExactlyOnceWith(RUN_ID, {
    message: "Also this",
  });
  expect(mocks.create).toHaveBeenCalledOnce();

  fireEvent.click(screen.getByRole("button", { name: "Stop run" }));
  fireEvent.click(screen.getByRole("button", { name: "Stop run" }));
  expect(mocks.cancel).toHaveBeenCalledExactlyOnceWith(RUN_ID);
});

it("answers an approval only when asked, and reads the run again on a conflict", async () => {
  const running = run({ status: "running", finishedAt: null, answer: null });
  sessionStorage.setItem(
    STORAGE,
    JSON.stringify({ sessionID: SESSION_ID, revision: 3, files: [] }),
  );
  mocks.sessionGet.mockResolvedValue({ runs: [running] });
  mocks.agUi.mockImplementation(
    waiting([
      {
        type: "tool.called",
        step: 1,
        callID: "call_1",
        tool: "write_file",
        arguments: "{}",
      },
      {
        type: "permission.asked",
        request: {
          id: "per_1",
          runID: RUN_ID,
          callID: "call_1",
          tool: "write_file",
          resources: ["note.txt"],
          arguments: "{}",
        },
      },
    ]),
  );
  mocks.reply.mockRejectedValue(new Client.Error(404, "No pending request"));
  render(<Harness />);

  // A reload restores the session and answers nothing by itself.
  const allow = await screen.findByRole("button", { name: "Allow once" });
  expect(screen.getByText(/A server restart ends it/)).toBeInTheDocument();
  expect(mocks.reply).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
  const reads = mocks.sessionGet.mock.calls.length;

  fireEvent.click(allow);

  expect(await screen.findByText("No pending request")).toBeInTheDocument();
  expect(mocks.sessionGet.mock.calls.length).toBeGreaterThan(reads);
});

it("shows the connect controls for a run that needs a connection", async () => {
  const running = run({ status: "running", finishedAt: null, answer: null });
  sessionStorage.setItem(
    STORAGE,
    JSON.stringify({ sessionID: SESSION_ID, revision: 3, files: [] }),
  );
  mocks.sessionGet.mockResolvedValue({ runs: [running] });
  mocks.agUi.mockImplementation(
    waiting([
      {
        type: "tool.called",
        step: 1,
        callID: "call_1",
        tool: "tickets_create",
        arguments: "{}",
      },
      {
        type: "connection.required",
        request: {
          id: "con_01900000-0000-7000-8000-000000000001",
          runID: RUN_ID,
          callID: "call_1",
          tool: "tickets_create",
          toolboxID: "tbx_01900000-0000-7000-8000-000000000001",
          toolbox: "Tickets",
          authSchemeID: "service",
          arguments: "{}",
        },
      },
    ]),
  );
  const fetch = vi.fn(async () =>
    Response.json({ authorizationUrl: "https://auth.example.com/start" }),
  );
  vi.stubGlobal("fetch", fetch);
  render(<Harness />);

  fireEvent.click(await screen.findByRole("button", { name: "Connect" }));

  expect(
    await screen.findByRole("link", { name: "Open sign-in in a new tab" }),
  ).toHaveAttribute("href", "https://auth.example.com/start");
  expect(fetch).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});

it("keeps a file attached for the next message across a reload", async () => {
  sessionStorage.setItem(
    STORAGE,
    JSON.stringify({
      sessionID: SESSION_ID,
      revision: 3,
      files: [{ key: "k1", name: "next.csv", id: "art_2" }],
    }),
  );
  mocks.sessionGet.mockResolvedValue({ runs: [run()] });
  render(<Harness />);

  expect(await screen.findByText("next.csv")).toBeInTheDocument();
  expect(mocks.upload).not.toHaveBeenCalled();
  expect(mocks.create).not.toHaveBeenCalled();
});

it("shows the session's stored task list, which a person's edit leaves no event for", async () => {
  mocks.create.mockResolvedValue(run());
  mocks.sessionGet.mockResolvedValue({ runs: [run()] });
  mocks.tasks.mockResolvedValue({
    ...TaskList.empty(),
    revision: 2,
    objective: "Ship the <i>order</i>",
    items: [{ text: "Pack it", status: "doing" }],
  });
  render(<Harness />);

  type("Task", "Say hello");
  await start();

  expect(await screen.findByText("Ship the <i>order</i>")).toBeInTheDocument();
  expect(screen.getByText("Pack it")).toBeInTheDocument();
  expect(mocks.tasks).toHaveBeenCalledWith(SESSION_ID);
});
