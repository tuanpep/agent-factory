import { AgUi } from "@xone/contracts/ag-ui";
import { Client } from "@xone/contracts/client";
import type { Event } from "@xone/contracts/event";
import { Run } from "@xone/contracts/run";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  EXPECTED,
  RUNS,
  shownFacts,
  type RunName,
} from "@xone/ui/testing/runs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { useRunEvents } from "@/app/_lib/use-run-events";
import { render } from "@/test/render";
import { RunOutcome } from "./run-outcome";

const mocks = vi.hoisted(() => ({
  agUi: vi.fn(),
  artifacts: vi.fn(),
  download: vi.fn(),
  writes: vi.fn(),
  review: vi.fn(),
  settled: vi.fn(async (): Promise<unknown> => undefined),
  get: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: { run: mocks, wait: { settled: mocks.settled } },
}));

type Handlers = { after: number; onEvent: (frame: AgUi.Frame) => void };

function frames(run: Run.Info, events: Event.Streamed[]) {
  return AgUi.expand(run, events);
}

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
  return { info, running, events: RUNS[name].events as Event.Streamed[] };
}

function Harness({ run }: { run: Run.Info }) {
  const { events, reconnecting } = useRunEvents(
    run.id,
    run.status === "running",
  );
  return <RunOutcome run={run} events={events} reconnecting={reconnecting} />;
}

async function expectFacts(container: HTMLElement, name: RunName) {
  const { answer, error, files, ...facts } = EXPECTED[name];
  await waitFor(() => expect(shownFacts(container)).toEqual(facts), {
    timeout: 3000,
  });
  await waitFor(() =>
    expect(
      screen
        .queryAllByRole("button", { name: /^Download review/ })
        .map((node) => node.getAttribute("aria-label")),
    ).toEqual(files.map((file) => `Download ${file}`)),
  );
  const text = container.textContent ?? "";
  if (answer) expect(text.split(answer)).toHaveLength(2);
  if (error) expect(text).toContain(error);
  expect(text).not.toContain('{"amount"');
}

beforeEach(() => {
  mocks.agUi.mockReset();
  mocks.artifacts.mockReset();
  mocks.download.mockReset();
});

describe.each(names)("%s", (name) => {
  const { info, running, events } = recorded(name);
  beforeEach(() => {
    mocks.artifacts.mockResolvedValue(RUNS[name].artifacts);
  });

  it("shows the same facts as Chat while the events arrive", async () => {
    mocks.agUi.mockImplementation(async (_: string, { onEvent }: Handlers) =>
      frames(running, events).forEach(onEvent),
    );
    await expectFacts(render(<Harness run={running} />).container, name);
  });

  it("resumes after a dropped stream and ignores the overlap", async () => {
    const stored = frames(
      running,
      events.filter((event) => "seq" in event),
    );
    const half = Math.ceil(stored.length / 2);
    mocks.agUi
      .mockImplementationOnce(async (_: string, { onEvent }: Handlers) => {
        stored.slice(0, half).forEach(onEvent);
        throw new TypeError("network");
      })
      .mockImplementation(async (_: string, { onEvent }: Handlers) =>
        stored.slice(Math.max(0, half - 2)).forEach(onEvent),
      );
    await expectFacts(render(<Harness run={running} />).container, name);
    expect(mocks.agUi).toHaveBeenLastCalledWith(
      info.id,
      expect.objectContaining({ after: half }),
    );
  });

  it("shows them after a reload", async () => {
    mocks.agUi.mockImplementation(async (_: string, { onEvent }: Handlers) =>
      frames(
        info,
        events.filter((event) => "seq" in event),
      ).forEach(onEvent),
    );
    await expectFacts(render(<Harness run={info} />).container, name);
  });
});

it("announces the end of a run without moving focus", async () => {
  const { running, events } = recorded("deniedTicket");
  mocks.artifacts.mockResolvedValue([]);
  let finish = () => {};
  mocks.agUi.mockImplementation(
    (_: string, { onEvent }: Handlers) =>
      new Promise<void>((resolve) => {
        finish = () => {
          frames(running, events).forEach(onEvent);
          resolve();
        };
      }),
  );
  render(
    <>
      <button>elsewhere</button>
      <Harness run={running} />
    </>,
  );
  const region = screen.getByRole("status");
  expect(region).toBeEmptyDOMElement();
  screen.getByRole("button", { name: "elsewhere" }).focus();
  finish();
  await waitFor(() =>
    expect(region).toHaveTextContent("Run status: Completed"),
  );
  expect(screen.getByRole("button", { name: "elsewhere" })).toHaveFocus();
});

it("drops the download of a file that is gone and keeps focus on the reason", async () => {
  const { info } = recorded("success");
  mocks.agUi.mockResolvedValue(undefined);
  mocks.artifacts.mockResolvedValue(RUNS.success.artifacts);
  mocks.download.mockRejectedValue(new Client.Error(404, "Not found"));
  render(<Harness run={info} />);

  const button = await screen.findByRole("button", {
    name: "Download review-report.md",
  });
  button.focus();
  fireEvent.click(button);

  const reason = await screen.findByText("File no longer available");
  expect(reason).toHaveFocus();
  expect(
    screen.queryByRole("button", { name: "Download review-report.md" }),
  ).not.toBeInTheDocument();
});

it("renders a repeated warning once", () => {
  const { info } = recorded("missingFile");
  const [warning] = EXPECTED.missingFile.warnings;
  mocks.artifacts.mockResolvedValue([]);
  render(
    <RunOutcome
      run={{ ...info, warnings: [warning, warning] }}
      events={[]}
      reconnecting={false}
    />,
  );
  expect(screen.getAllByText(warning)).toHaveLength(1);
});

it("shows a waiting approval to read, with the call still only proposed", async () => {
  const { running, events } = recorded("deniedTicket");
  const stored = events.filter((event) => "seq" in event);
  const asked = stored.findIndex((event) => event.type === "permission.asked");
  mocks.artifacts.mockResolvedValue([]);

  render(
    <RunOutcome
      run={running}
      events={stored.slice(0, asked + 1) as Event.Info[]}
      reconnecting={false}
    />,
  );

  expect(screen.getByRole("status")).toHaveTextContent(
    "Run status: Waiting for approval",
  );
  expect(
    screen.getByRole("group", { name: "Approval needed" }),
  ).toHaveTextContent("tickets_create_ticket");
  expect(
    screen.queryByRole("button", { name: /Approve|Reject|Change this/ }),
  ).not.toBeInTheDocument();
  expect(screen.queryByRole("img", { name: "Done" })).not.toBeInTheDocument();
});

it("offers the review of a write that got no answer", async () => {
  const { info } = recorded(names[0]!);
  const base = { runID: info.id, time: info.createdAt, step: 1, callID: "w" };
  mocks.artifacts.mockResolvedValue([]);
  mocks.writes.mockResolvedValue([
    { id: "eff_1", tool: "tickets_create", arguments: "{}", state: "unknown" },
  ]);
  mocks.review.mockResolvedValue(undefined);
  render(
    <RunOutcome
      run={info}
      reconnecting={false}
      events={[
        {
          ...base,
          seq: 1,
          type: "tool.called",
          tool: "tickets_create",
          arguments: "{}",
        },
        {
          ...base,
          seq: 2,
          type: "tool.finished",
          tool: "tickets_create",
          output: "Error: timeout",
          isError: true,
          durationMs: 1,
          write: { effectID: "eff_1", state: "unknown" },
        },
      ]}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "It did not happen" }),
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Record that it did not happen" }),
  );
  await waitFor(() =>
    expect(mocks.review).toHaveBeenCalledExactlyOnceWith(info.id, "eff_1", {
      outcome: "not_applied",
    }),
  );
  expect(mocks.writes).toHaveBeenCalledWith(info.id);
});

it("names the child agents still running", () => {
  const { running } = recorded("success");
  const base = { runID: running.id, time: running.createdAt, step: 1 };
  mocks.artifacts.mockResolvedValue([]);
  render(
    <RunOutcome
      run={running}
      reconnecting={false}
      events={["reader", "checker"].flatMap((agent, index): Event.Info[] => [
        {
          ...base,
          seq: index * 2 + 1,
          type: "tool.called",
          callID: agent,
          tool: "task",
          arguments: "{}",
        },
        {
          ...base,
          seq: index * 2 + 2,
          type: "subagent.started",
          callID: agent,
          childRunID: `run_${agent}`,
          agent,
        },
      ])}
    />,
  );
  expect(
    screen.getByText("Still running: reader, checker"),
  ).toBeInTheDocument();
  expect(screen.getByText("reader is still running")).toBeInTheDocument();
});

describe("a request that is already closed", () => {
  const { running, events } = recorded("deniedTicket");
  const asked = events.slice(
    0,
    events.findIndex((event) => event.type === "permission.asked") + 1,
  ) as Event.Info[];
  const closed = { status: "resolved", decision: { action: "once" } };

  const outcome = (reply: () => Promise<unknown>) =>
    render(
      <RunOutcome
        run={running}
        events={asked}
        reconnecting={false}
        actions={{ reply, answer: async () => {}, connect: () => null }}
      />,
    );

  beforeEach(() => {
    mocks.artifacts.mockResolvedValue([]);
  });

  it("shows the saved decision instead of controls", async () => {
    mocks.settled.mockResolvedValueOnce(closed);
    outcome(async () => {});

    expect(await screen.findByText(/already closed/)).toHaveTextContent(
      "Allowed once.",
    );
    expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  });

  it("replaces stale controls with the decision a refused reply finds", async () => {
    outcome(async () => closed);

    fireEvent.click(screen.getByRole("button", { name: "Approve" }));

    expect(await screen.findByText(/already closed/)).toHaveTextContent(
      "Allowed once.",
    );
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
  });
});

it("shows what happened inside a delegated call when it is opened", async () => {
  const { info, events } = recorded("success");
  const call = events.find((event) => event.type === "subagent.started")!;
  mocks.artifacts.mockResolvedValue([]);
  mocks.get.mockResolvedValue({
    ...info,
    id: call.childRunID,
    agent: call.agent,
    answer: "The limit is 500.",
  });
  mocks.agUi.mockResolvedValue(undefined);
  render(
    <RunOutcome
      run={info}
      events={events.filter((event) => "seq" in event)}
      reconnecting={false}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Open run" }));

  const opened = await screen.findByRole("group", {
    name: `Call to ${call.agent}`,
  });
  expect(opened).toHaveTextContent("Completed");
  expect(mocks.get).toHaveBeenCalledWith(call.childRunID);
});
