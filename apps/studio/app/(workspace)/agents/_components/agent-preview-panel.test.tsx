import { AgentPreview } from "@xone/contracts/agent-preview";
import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { AgentPreviewPanel, RECHECK_MS } from "./agent-preview-panel";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000009";

const preview = (overrides: Partial<AgentPreview.Info> = {}) =>
  AgentPreview.Info.parse({
    agentID: AGENT_ID,
    revision: 3,
    fingerprint: "first",
    state: "ready",
    problems: [],
    model: { id: "sample-model", fallbacks: [], status: "available" },
    tools: [
      {
        toolboxID: "tbx_01900000-0000-7000-8000-000000000001",
        toolboxName: "orders",
        toolboxVersion: 2,
        sourceID: "api",
        operationID: "lookup",
        name: "orders_lookup",
        definitionHash: "a".repeat(64),
        deferred: false,
        effect: "read",
        approval: "allow",
        conditional: false,
        requires: [
          {
            kind: "connection",
            authSchemeID: "key",
            mode: "shared",
            state: "missing",
          },
        ],
        status: "needs_setup",
      },
    ],
    builtins: [],
    parts: [],
    knowledge: [],
    children: [],
    context: { promptTokens: 10, toolTokens: 20, totalTokens: 30 },
    hidden: ["tools"],
    ...overrides,
  });

let answers: (AgentPreview.Info | Error)[] = [];
const requests: string[] = [];

beforeEach(() => {
  answers = [preview()];
  requests.length = 0;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    requests.push(String(input));
    const answer = answers.length > 1 ? answers.shift()! : answers[0]!;
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve(
      new Response(JSON.stringify(answer), {
        headers: { "Content-Type": "application/json" },
      }),
    );
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const settle = (ms = 1) => act(() => vi.advanceTimersByTimeAsync(ms));
const panel = (
  props: Partial<{ revision: number; dirty: boolean; allowed: boolean }> = {},
) => (
  <AgentPreviewPanel
    agentID={AGENT_ID}
    revision={3}
    dirty={false}
    allowed
    {...props}
  />
);
const status = () => screen.getByRole("status").textContent;

it("is marked out of date on edit and is only refreshed by saving", async () => {
  const view = render(panel());
  await settle();
  expect(status()).toContain("Current");

  view.rerender(panel({ dirty: true }));
  expect(status()).toContain("Out of date");
  expect(screen.getByRole("button", { name: "Check again" })).toBeDisabled();
  await settle(RECHECK_MS * 2);
  act(() => void window.dispatchEvent(new Event("focus")));
  expect(requests).toHaveLength(1);

  answers = [preview({ revision: 4, fingerprint: "saved" })];
  view.rerender(panel({ revision: 4 }));
  expect(screen.queryByText("orders_lookup")).not.toBeInTheDocument();
  await settle();
  expect(status()).toContain("Saved revision 4");
  expect(status()).toContain("Current");
});

it("says when a dependency changed, or the saved draft or the check moved on", async () => {
  answers = [
    preview(),
    preview({ fingerprint: "second" }),
    preview({ revision: 5 }),
    new Error("offline"),
  ];
  render(panel());
  await settle();
  await settle(RECHECK_MS);
  expect(
    screen.getByText("Something this draft depends on changed"),
  ).toBeInTheDocument();
  await settle(RECHECK_MS);
  expect(status()).toContain("Out of date");
  expect(screen.getByText(/now revision 5/)).toBeInTheDocument();
  await settle(RECHECK_MS);
  expect(status()).toContain("Out of date");
});

it("offers setup and the check through native controls in keyboard order", async () => {
  render(panel());
  await settle();
  const button = screen.getByRole("button", { name: "Check again" });
  const toolbox = screen.getByRole("link", { name: "orders" });
  const connections = screen.getByRole("link", { name: "Open Connections" });
  expect(toolbox).toHaveAttribute(
    "href",
    "/toolboxes/tbx_01900000-0000-7000-8000-000000000001",
  );
  expect(connections).toHaveAttribute("href", "/connections");
  for (const element of [button, toolbox, connections]) {
    element.focus();
    expect(element).toHaveFocus();
    expect(element).not.toHaveAttribute("tabindex", "-1");
  }
  expect(
    screen.getByText("This agent uses tools you may not see."),
  ).toBeInTheDocument();
  expect(screen.getByText(/ask_user/)).toBeInTheDocument();
  fireEvent.click(button);
  await settle();
  expect(requests).toHaveLength(2);
});

it("lists tools without a table, so a narrow screen can wrap them", async () => {
  vi.stubGlobal("innerWidth", 320);
  const view = render(panel());
  await settle();
  expect(view.container.querySelector("table")).toBeNull();
  expect(screen.getByRole("list")).toHaveTextContent("orders_lookup");
});

it("asks for nothing when the person may not read the draft", async () => {
  render(panel({ allowed: false }));
  await settle();
  expect(screen.getByText(/Only this agent's maintainers/)).toBeInTheDocument();
  expect(requests).toEqual([]);
});

it("shows the matched routing rule and previews another region", async () => {
  answers = [
    preview({ route: { rule: "eu", revision: "b".repeat(64), profile: "eu" } }),
  ];
  render(panel());
  await settle();

  expect(
    screen.getByText("Matched rule eu · model profile eu · bbbbbbbb"),
  ).toBeInTheDocument();

  fireEvent.change(screen.getByLabelText("Preview as region"), {
    target: { value: "us" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  await settle();

  expect(requests.at(-1)).toContain("region=us");
});
