import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { expect, test } from "@playwright/test";
import { AgUi } from "@xone/contracts/ag-ui";
import type { Event } from "@xone/contracts/event";
import { Sse } from "@xone/contracts/sse";

import { sessionPage } from "./api";
import { en } from "./messages";

const agent = {
  id: "agent_1",
  name: "Assistant",
  description: "",
  mode: "primary",
  model: "test",
  tools: [],
};
const time = "2026-01-01T00:00:00.000Z";
const run = {
  id: "run_1",
  task: "Summarize the workspace",
  agentID: agent.id,
  agent: agent.name,
  model: "test",
  parentRunID: null,
  sessionID: "session_1",
  status: "running",
  createdAt: time,
  finishedAt: null,
  answer: null,
  steps: 0,
  toolCalls: 0,
  toolErrors: 0,
  usage: { input: 0, output: 0, total: 0, cached: 0, cost: 0 },
};
const child = {
  ...run,
  id: "run_2",
  agent: "Researcher",
  parentRunID: run.id,
  sessionID: null,
};
const session = {
  id: run.sessionID,
  agentID: agent.id,
  agent: agent.name,
  title: "Workspace summary",
  createdAt: time,
  updatedAt: time,
  lastRunID: null,
};

/** A real event stream that stays open, so each phase holds until the test sends the next event. */
async function eventStreams() {
  const open = new Map<string, ServerResponse>();
  const seqs = new Map<string, number>();
  const expansions = new Map<string, number>();
  const translators = new Map<string, ReturnType<typeof AgUi.translator>>();
  const write = (runID: string, event: Event.Streamed) => {
    const translator =
      translators.get(runID) ??
      AgUi.translator({
        id: runID,
        task: "",
        agent: "",
        model: "",
        sessionID: null,
        parentRunID: null,
      });
    translators.set(runID, translator);
    for (const item of translator.push(event)) {
      if (!("seq" in event)) {
        open.get(runID)?.write(Sse.encode("event", item));
        continue;
      }
      const seq = (expansions.get(runID) ?? 0) + 1;
      expansions.set(runID, seq);
      open.get(runID)?.write(Sse.encode("event", item, seq));
    }
  };
  const server = createServer((request, response) => {
    const id = request.url?.split("/")[3] ?? "";
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.flushHeaders();
    open.set(id, response);
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    async send(runID: string, event: Event.Input, secondsAgo = 0) {
      await expect.poll(() => open.has(runID)).toBe(true);
      const seq = (seqs.get(runID) ?? 0) + 1;
      seqs.set(runID, seq);
      const at = new Date(Date.now() - secondsAgo * 1000).toISOString();
      write(runID, { ...event, runID, seq, time: at } as Event.Info);
    },
    type(runID: string, step: number, ...deltas: string[]) {
      for (const delta of deltas)
        write(runID, { runID, type: "text.delta", step, delta });
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

test("one status line follows the reply from sending to the answer", async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  const streams = await eventStreams();
  let deliver = () => {};
  const delivered = new Promise<void>((resolve) => {
    deliver = resolve;
  });
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/ag-ui"))
      return route.continue({ url: streams.url + path });
    if (path.endsWith("/artifacts")) return route.fulfill({ json: [] });
    if (path.endsWith("/cancel")) return route.fulfill({ status: 204 });
    if (path === "/api/agents") return route.fulfill({ json: [agent] });
    if (path === "/api/sessions")
      return route.fulfill({ json: sessionPage([session]) });
    if (path === `/api/sessions/${session.id}`)
      return route.fulfill({ json: { session, runs: [] } });
    if (path === `/api/runs/${child.id}`) return route.fulfill({ json: child });
    if (path === "/api/runs" && route.request().method() === "POST") {
      await delivered;
      return route.fulfill({ json: run });
    }
    if (path === "/api/runs")
      return route.fulfill({ json: { items: [], nextCursor: null } });
    return route.fulfill({ status: 404 });
  });

  try {
    await page.goto(`/?chat=${session.id}`);
    await expect(
      page.getByRole("heading", { name: en.Agent.empty }),
    ).toBeVisible();
    const composer = page.getByRole("textbox", { name: en.Agent.task });
    await composer.fill(run.task);
    await expect(
      page.getByRole("button", { name: en.Agent.run, exact: true }),
    ).toBeEnabled();
    await composer.press("Enter");
    await expect(
      page.getByRole("button", { name: en.Agent.sending }),
    ).toHaveAttribute("data-loading", "true");
    deliver();

    const card = page.locator(`#run-${run.id}`);
    // The run's settled status keeps an empty live region mounted; the progress line is the one with text.
    const status = card.getByRole("status").filter({ hasText: /./ });
    await expect(status).toHaveText(en.Agent.thinking);

    await streams.send(run.id, {
      type: "model.retried",
      step: 1,
      attempt: 2,
      delayMs: 500,
      reason: "rate_limit",
      message: "Slow down",
    });
    await expect(status).toHaveText("Retrying the model call (attempt 2)…");

    // Hold the next paint so a burst must wait and then appear together.
    const frames = await page.evaluateHandle(() => {
      const request = window.requestAnimationFrame;
      const cancel = window.cancelAnimationFrame;
      const pending = new Map<number, FrameRequestCallback>();
      let next = 0;
      window.requestAnimationFrame = (callback) => {
        pending.set(--next, callback);
        return next;
      };
      window.cancelAnimationFrame = (id) => {
        if (!pending.delete(id)) cancel.call(window, id);
      };
      return {
        count: () => pending.size,
        release() {
          window.requestAnimationFrame = request;
          window.cancelAnimationFrame = cancel;
          pending.forEach((callback) => callback(performance.now()));
          pending.clear();
        },
      };
    });
    streams.type(run.id, 1, "I'll read", " the workspace", " now.");
    await expect.poll(() => frames.evaluate((frame) => frame.count())).toBe(1);
    expect(await card.getByText("I'll read", { exact: false }).count()).toBe(0);
    await frames.evaluate((frame) => frame.release());
    await expect(card.getByText("I'll read the workspace now.")).toBeVisible();
    await expect(status).toHaveText(en.Agent.responding);

    // The plan stays in place while its tool runs.
    const plan = "I'll read the overview first.";
    await streams.send(run.id, {
      type: "step.finished",
      step: 1,
      text: plan,
      finishReason: "tool_calls",
      usage: null,
    });
    const path = `${"folder/".repeat(40)}README.md`;
    await streams.send(
      run.id,
      {
        type: "tool.called",
        step: 1,
        callID: "c1",
        tool: "read_file",
        arguments: JSON.stringify({ path }),
      },
      65,
    );
    await expect(status).toHaveText("Running read_file…");
    await expect(card.getByText(plan)).toBeVisible();
    await expect(card.getByText(path)).toBeVisible();
    await expect(card.getByText(/^1 min \d+ s$/)).toBeVisible();
    await page.setViewportSize({ width: 320, height: 568 });
    const time = await card.getByText(/^1 min \d+ s$/).boundingBox();
    expect(time && time.x + time.width).toBeLessThanOrEqual(320);
    await page.setViewportSize({ width: 1280, height: 720 });

    await streams.send(run.id, {
      type: "tool.finished",
      step: 1,
      callID: "c1",
      tool: "read_file",
      output: "# Overview",
      isError: false,
      durationMs: 400,
    });
    await expect(status).toHaveText(en.Agent.thinking);
    await expect(card.getByText(/^\d+ s$/)).toHaveCount(0);

    await streams.send(run.id, {
      type: "tool.called",
      step: 2,
      callID: "c2",
      tool: "task",
      arguments: "{}",
    });
    await streams.send(run.id, {
      type: "subagent.started",
      step: 2,
      callID: "c2",
      childRunID: child.id,
      agent: child.agent,
    });
    await streams.send(child.id, {
      type: "tool.called",
      step: 1,
      callID: "d1",
      tool: "http_fetch",
      arguments: "{}",
    });
    await expect(status).toHaveText("Researcher: Running http_fetch…");

    await card.getByRole("button", { name: en.Agent.stop }).click();
    await expect(status).toHaveText(en.Agent.stopping);

    await streams.send(run.id, {
      type: "run.finished",
      status: "completed",
      answer: "Two files.",
      steps: 2,
      toolCalls: 2,
      toolErrors: 0,
      usage: run.usage,
    });
    await expect(card.getByText("Two files.")).toBeVisible();
    await expect(status).toHaveCount(0);
    await expect(card.getByText(plan)).toBeHidden();
  } finally {
    streams.close();
  }
});
