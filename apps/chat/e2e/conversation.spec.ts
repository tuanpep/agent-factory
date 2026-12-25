import { expect, test, type Page } from "@playwright/test";
import type { Event } from "@xone/contracts/event";
import { Sse } from "@xone/contracts/sse";

import { sessionPage } from "./api";
import { en } from "./messages";

const time = "2026-01-01T00:00:00.000Z";
const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 };
const agent = {
  id: "agent_1",
  name: "Assistant",
  description: "",
  mode: "primary",
  model: "test",
  tools: [],
};
const researcher = {
  ...agent,
  id: "agent_2",
  name: "Researcher",
  description: "Compares sources and summarizes findings.",
  mode: "all",
};
const session = {
  id: "session_1",
  agentID: agent.id,
  agent: agent.name,
  title: "Test conversation",
  createdAt: time,
  updatedAt: time,
  lastRunID: "run_1",
};
const researchSession = {
  ...session,
  id: "session_2",
  agentID: researcher.id,
  agent: researcher.name,
  title: "Research conversation",
  lastRunID: null,
};
const run = {
  id: "run_1",
  task: "Write a note",
  agentID: agent.id,
  agent: agent.name,
  model: "test",
  parentRunID: null,
  sessionID: session.id,
  status: "running",
  createdAt: time,
  finishedAt: null,
  answer: null,
  steps: 0,
  toolCalls: 0,
  toolErrors: 0,
  usage,
};
const events: Event.Info[] = [
  {
    runID: run.id,
    seq: 1,
    time,
    type: "run.started",
    task: run.task,
    agent: agent.name,
    model: "test",
  },
  {
    runID: run.id,
    seq: 2,
    time,
    type: "tool.called",
    step: 1,
    callID: "call_1",
    tool: "write",
    arguments: "{}",
  },
  {
    runID: run.id,
    seq: 3,
    time,
    type: "permission.asked",
    request: {
      id: "request_1",
      runID: run.id,
      callID: "call_1",
      tool: "write",
      resources: ["note.txt"],
      arguments: "{}",
    },
  },
  {
    runID: run.id,
    seq: 4,
    time,
    type: "permission.replied",
    requestID: "request_1",
    callID: "call_1",
    reply: "once",
    timedOut: false,
  },
  {
    runID: run.id,
    seq: 5,
    time,
    type: "run.finished",
    status: "completed",
    answer: "Note written.",
    steps: 1,
    toolCalls: 1,
    toolErrors: 0,
    usage,
  },
];

async function fixture(
  page: Page,
  delivery: "ok" | "rejected" | "dropped" | "delayed" = "ok",
  agents = [agent],
) {
  let created = false;
  let researchCreated = false;
  let sent = false;
  let approved = false;
  const afters: number[] = [];
  const replies: unknown[] = [];
  const sessionRequests: unknown[] = [];
  const runRequests: unknown[] = [];
  let submissions = 0;
  let completePost = () => {};
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === "/api/agents") return route.fulfill({ json: agents });
    if (path === "/api/sessions" && request.method() === "GET")
      return route.fulfill({
        json: sessionPage([
          ...(created ? [session] : []),
          ...(researchCreated ? [researchSession] : []),
        ]),
      });
    if (path === "/api/sessions" && request.method() === "POST") {
      const payload = request.postDataJSON();
      sessionRequests.push(payload);
      if (payload.agentID === researcher.id) {
        researchCreated = true;
        return route.fulfill({ json: researchSession });
      }
      created = true;
      return route.fulfill({ json: session });
    }
    if (path === `/api/sessions/${researchSession.id}`)
      return route.fulfill({ json: { session: researchSession, runs: [] } });
    if (path === `/api/sessions/${session.id}`)
      return route.fulfill({ json: { session, runs: sent ? [run] : [] } });
    if (path === "/api/runs" && request.method() === "GET")
      return route.fulfill({ json: { items: [], nextCursor: null } });
    if (path === "/api/runs" && request.method() === "POST") {
      const payload = request.postDataJSON();
      runRequests.push(payload);
      submissions++;
      if (payload.sessionID === researchSession.id)
        return route.fulfill({
          json: {
            ...run,
            id: "run_2",
            task: payload.task,
            sessionID: researchSession.id,
            agentID: researcher.id,
            agent: researcher.name,
            status: "completed",
            finishedAt: time,
            answer: "Research complete.",
          },
        });
      if (delivery === "delayed")
        await new Promise<void>((resolve) => {
          completePost = resolve;
        });
      if (delivery === "rejected")
        return route.fulfill({
          status: 400,
          json: { error: { code: "bad_request", message: "Rejected" } },
        });
      sent = true;
      if (delivery === "delayed")
        return route.fulfill({ json: run }).catch(() => undefined);
      if (delivery === "dropped") return route.abort();
      return route.fulfill({ json: run });
    }
    if (path === `/api/runs/${run.id}/events`) {
      const after = Number(url.searchParams.get("after"));
      afters.push(after);
      const available = approved ? events : events.slice(0, 3);
      return route.fulfill({
        contentType: "text/event-stream",
        body: available
          .filter((event) => event.seq > after)
          .map((event) => Sse.encode("event", event, event.seq))
          .join(""),
      });
    }
    if (path === "/api/permissions/request_1/reply") {
      replies.push(request.postDataJSON());
      approved = true;
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ status: 404 });
  });
  return {
    afters,
    replies,
    sessionRequests,
    runRequests,
    submissions: () => submissions,
    completePost: () => completePost(),
  };
}

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

function agentPicker(page: Page, name: string) {
  return page.getByRole("button", {
    name: en.Agent.agentChoice.replace("{name}", name),
  });
}

for (const layout of ["desktop", "mobile"]) {
  test(`conversation search filters by title and agent in a modal on ${layout}`, async ({
    page,
  }) => {
    const mobile = layout === "mobile";
    if (mobile) await page.setViewportSize({ width: 390, height: 844 });
    await fixture(page, "ok", [agent, researcher]);
    await page.route(/\/api\/sessions\?/, (route) =>
      route.fulfill({ json: sessionPage([session, researchSession]) }),
    );
    await page.route(/\/api\/search(\?|$)/, (route) => {
      const q = (
        new URL(route.request().url()).searchParams.get("q") ?? ""
      ).toLowerCase();
      const matches = (...values: string[]) =>
        !q || values.some((value) => value.toLowerCase().includes(q));
      return route.fulfill({
        json: {
          conversations: [session, researchSession].filter((item) =>
            matches(item.title, item.agent),
          ),
          agents: [agent, researcher].filter((item) =>
            matches(item.name, item.description),
          ),
          files: [],
        },
      });
    });
    await page.goto("/");
    if (mobile) {
      await page.getByRole("button", { name: en.Shell.openNavigation }).click();
    }
    const history = page.getByRole("navigation", {
      name: en.Agent.historyLabel,
    });
    const first = history.getByRole("link", { name: session.title });
    const second = history.getByRole("link", { name: researchSession.title });
    await expect(first).toBeVisible();
    await expect(second).toBeVisible();
    const researcherRow = history.getByRole("button", {
      name: researcher.name,
    });
    await expect(researcherRow).toBeVisible();
    await page
      .getByRole("button", { name: en.Agent.search, exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: en.Agent.search,
      exact: true,
    });
    await expect(dialog).toBeVisible();
    await expect(
      dialog.getByRole("tab", { name: en.Agent.searchAll }),
    ).toHaveAttribute("aria-selected", "true");
    const search = dialog.getByRole("searchbox", {
      name: en.Agent.search,
    });
    const resultFirst = dialog.getByRole("link", { name: session.title });
    const resultSecond = dialog.getByRole("link", {
      name: researchSession.title,
    });
    const agentResult = dialog.getByRole("button", { name: researcher.name });
    await expect(resultFirst).toBeVisible();
    await expect(resultSecond).toBeVisible();
    await search.fill("  TEST CONV  ");
    await expect(resultFirst).toBeVisible();
    await expect(resultSecond).toHaveCount(0);
    await search.fill("rEsEaRcHeR");
    await expect(resultFirst).toHaveCount(0);
    await expect(resultSecond).toBeVisible();
    await expect(agentResult).toBeVisible();
    await dialog
      .getByRole("tab", { name: en.Agent.searchConversationsTab })
      .click();
    await expect(resultSecond).toBeVisible();
    await expect(agentResult).toBeHidden();
    await dialog.getByRole("tab", { name: en.Agent.searchAgentsTab }).click();
    await expect(resultSecond).toBeHidden();
    await expect(agentResult).toBeVisible();
    await dialog.getByRole("tab", { name: en.Agent.searchFilesTab }).click();
    await expect(dialog.getByRole("status")).toHaveText(
      en.Agent.searchNoResults,
    );
    await dialog.getByRole("tab", { name: en.Agent.searchAll }).click();
    await search.fill("missing");
    await expect(dialog.getByRole("status")).toHaveText(
      en.Agent.searchNoResults,
    );
    await search.clear();
    await expect(resultFirst).toBeVisible();
    await expect(resultSecond).toBeVisible();
    await resultSecond.click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\?chat=session_2/);
  });
}

test("master search files tab lists and downloads generated files", async ({
  page,
}) => {
  const artifact = {
    id: "art_report",
    filename: "report.md",
    mediaType: "text/plain",
    sizeBytes: 8,
    version: 1,
    createdAt: time,
  };
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/agents") return route.fulfill({ json: [agent] });
    if (path === "/api/sessions")
      return route.fulfill({ json: sessionPage([session]) });
    if (path === "/api/search")
      return route.fulfill({
        json: {
          conversations: [session],
          agents: [agent],
          files: [{ ...artifact, runID: run.id, agent: agent.name }],
        },
      });
    if (path === "/api/runs")
      return route.fulfill({ json: { items: [run], nextCursor: null } });
    if (path === `/api/runs/${run.id}/artifacts`)
      return route.fulfill({ json: [artifact] });
    if (path === `/api/runs/${run.id}/artifacts/${artifact.id}/download`)
      return route.fulfill({
        body: "# Report",
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": 'attachment; filename="report.md"',
        },
      });
    if (path === `/api/runs/${run.id}/events`)
      return route.fulfill({
        contentType: "text/event-stream",
        body: events
          .map((event) => Sse.encode("event", event, event.seq))
          .join(""),
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto("/");
  await page
    .getByRole("button", { name: en.Agent.search, exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en.Agent.search,
    exact: true,
  });
  await dialog.getByRole("tab", { name: en.Agent.searchFilesTab }).click();
  await dialog.getByRole("searchbox", { name: en.Agent.search }).fill("REPORT");
  const file = dialog.getByRole("button", { name: /report\.md/ });
  await expect(file).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    file.click(),
  ]);
  expect(download.suggestedFilename()).toBe(artifact.filename);
});

test("composer Stop shares the request with the turn, retries failures, and preserves the draft", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const playback = await fixture(page);
  let stops = 0;
  let rejectFirst = () => {};
  const first = new Promise<void>((resolve) => {
    rejectFirst = resolve;
  });
  await page.route(`**/api/runs/${run.id}/cancel`, async (route) => {
    expect(route.request().method()).toBe("POST");
    if (++stops === 1) {
      await first;
      return route.fulfill({
        status: 500,
        json: { error: { code: "internal", message: "Stop failed" } },
      });
    }
    return route.fulfill({ status: 204 });
  });
  await page.route(
    (url) => url.pathname === `/api/runs/${run.id}/events`,
    (route) => {
      if (stops < 2) return route.fallback();
      const resumed: Event.Info = {
        runID: run.id,
        seq: 4,
        time,
        type: "run.resumed",
        fromStep: 1,
        interruptedCalls: ["call_1"],
      };
      const finished: Event.Info = {
        runID: run.id,
        seq: 5,
        time,
        type: "run.finished",
        status: "aborted",
        answer: "",
        steps: 1,
        toolCalls: 1,
        toolErrors: 0,
        usage,
      };
      const after = Number(
        new URL(route.request().url()).searchParams.get("after"),
      );
      return route.fulfill({
        contentType: "text/event-stream",
        body: (stops === 2 ? [resumed] : [resumed, finished])
          .filter((event) => event.seq > after)
          .map((event) => Sse.encode("event", event, event.seq))
          .join(""),
      });
    },
  );

  await page.goto("/");
  await expect(agentPicker(page, agent.name)).toBeVisible();
  const task = page.getByRole("textbox", { name: en.Agent.task });
  await task.fill(run.task);
  await task.press("Enter");
  await expect(page).toHaveURL(/\?chat=session_1/);
  await expect(
    page.getByRole("group", { name: en.Agent.approvalTitle }),
  ).toBeVisible();
  const transcript = page.getByRole("region", { name: en.Agent.transcript });
  const composerButtons = page.locator("main button:not(article button)");
  const stop = composerButtons.and(
    page.getByRole("button", { name: en.Agent.stop, exact: true }),
  );
  const inlineStop = transcript.getByRole("button", {
    name: en.Agent.stop,
    exact: true,
  });
  const draft = "Line one\nLine two\nLine three\nLine four\nLine five";
  await task.fill(draft);
  await task.press("Enter");
  await expect(task).toHaveValue(draft);
  expect(stops).toBe(0);
  expect(playback.submissions()).toBe(1);
  await expect(stop).toBeInViewport({ ratio: 1 });
  try {
    await stop.click();
    await expect.poll(() => stops).toBe(1);
    await expect(
      transcript.getByRole("button", { name: en.Agent.stopping }),
    ).toBeDisabled();
    await expect(
      composerButtons.and(
        page.getByRole("button", { name: en.Agent.stopping }),
      ),
    ).toBeDisabled();
    await page.getByRole("button", { name: en.Shell.openNavigation }).click();
    await page
      .getByRole("dialog", { name: en.Agent.historyLabel })
      .getByRole("link", { name: en.Agent.newChat })
      .click();
    await expect(stop).toHaveCount(0);
    await page.goBack();
    await expect(task).toHaveValue(draft);
    await expect(
      composerButtons.and(
        page.getByRole("button", { name: en.Agent.stopping }),
      ),
    ).toBeDisabled();
    expect(stops).toBe(1);
  } finally {
    rejectFirst();
  }
  await expect(page.getByText("Stop failed", { exact: true })).toBeVisible();
  await expect(inlineStop).toBeEnabled();
  await expect(stop).toBeEnabled();
  await stop.click();
  await expect.poll(() => stops).toBe(2);
  await expect(stop).toBeEnabled();
  await expect(inlineStop).toBeEnabled();
  await stop.click();
  await expect(
    page.getByText(en.RunOutcome.status.aborted, { exact: true }),
  ).toBeVisible();
  await expect(task).toHaveValue(draft);
  await expect(
    page.getByRole("button", { name: en.Agent.run, exact: true }),
  ).toBeEnabled();
  expect(stops).toBe(3);
  expect(playback.submissions()).toBe(1);
});

test("standalone run history retains inline Stop", async ({ page }) => {
  await fixture(page);
  await page.route(/\/api\/runs(\?|$)/, (route) =>
    route.fulfill({
      json: { items: [{ ...run, sessionID: null }], nextCursor: null },
    }),
  );
  let stops = 0;
  await page.route(`**/api/runs/${run.id}/cancel`, (route) => {
    stops++;
    return route.fulfill({ status: 204 });
  });
  await page.goto("/?view=runs");
  const card = page.getByRole("article");
  await card.getByRole("button", { name: en.Agent.stop, exact: true }).click();
  await expect(
    card.getByRole("button", { name: en.Agent.stopping }),
  ).toBeDisabled();
  await expect.poll(() => stops).toBe(1);
});

test("mobile catalog opens a new draft for the selected agent without changing the existing conversation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const playback = await fixture(page, "ok", [
    agent,
    researcher,
    { ...agent, id: "agent_3", name: "Delegate only", mode: "subagent" },
  ]);
  await page.goto("/");
  const composer = page.getByRole("textbox", { name: en.Agent.task });
  const picker = agentPicker(page, agent.name);
  await expect(picker).toBeVisible();
  await expect(picker).toContainText(agent.name);
  await composer.fill("Original chat");
  await composer.press("Enter");
  await expect(page).toHaveURL(/\?chat=session_1/);
  await expect(
    page.getByRole("group", { name: en.Agent.approvalTitle }),
  ).toBeVisible();
  await composer.fill("Keep this follow-up");
  await expect(picker).not.toBeVisible();

  const open = page.getByRole("button", { name: en.Shell.openNavigation });
  const navigation = page.getByRole("dialog", { name: en.Agent.historyLabel });
  await open.click();
  await navigation.getByRole("link", { name: en.Agent.newChat }).click();
  await expect(picker).toBeVisible();
  await composer.fill("Compare sources");
  await page.goBack();
  await expect(composer).toHaveValue("Keep this follow-up");

  await open.click();
  const choice = navigation.getByRole("button", { name: researcher.name });
  await expect(choice.getByText(researcher.description)).toBeVisible();
  await expect(navigation.getByText("Delegate only")).toHaveCount(0);
  await choice.click();
  await expect(navigation).not.toBeVisible();
  await expect(open).toBeFocused();
  await expect(page).toHaveURL(/\/$/);
  await expect(agentPicker(page, researcher.name)).toBeVisible();
  await expect(composer).toHaveValue("Compare sources");
  await page.goBack();
  await expect(page).toHaveURL(/\?chat=session_1/);
  await expect(
    page.getByRole("main").getByText(agent.name, { exact: true }).first(),
  ).toBeVisible();
  await expect(composer).toHaveValue("Keep this follow-up");
  await page.goForward();
  await expect(agentPicker(page, researcher.name)).toBeVisible();
  await composer.press("Enter");
  await expect(page).toHaveURL(/\?chat=session_2/);
  await expect.poll(playback.submissions).toBe(2);
  expect(playback.sessionRequests).toEqual([
    { agentID: agent.id },
    { agentID: researcher.id },
  ]);
  expect(playback.runRequests.at(-1)).toEqual({
    sessionID: researchSession.id,
    task: "Compare sources",
  });
});

test("the composer grows and only plain Enter submits outside IME composition", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const playback = await fixture(page, "ok", [agent, researcher]);
  await page.goto("/");
  const picker = agentPicker(page, agent.name);
  await expect(picker).toBeVisible();
  await picker.click();
  const list = page.getByRole("dialog", {
    name: en.Agent.agentChoice.replace("{name}", agent.name),
  });
  await list.getByRole("button", { name: researcher.name }).click();
  const selected = agentPicker(page, researcher.name);
  await expect(selected).toBeVisible();

  const composer = page.getByRole("textbox", { name: en.Agent.task });
  const initialHeight = await composer.evaluate(
    (element) => element.clientHeight,
  );
  expect(initialHeight).toBeLessThanOrEqual(52);
  await composer.fill("Line one\nLine two\nLine three\nLine four\nLine five");
  expect(
    await selected.evaluate((element) => element.closest("form")),
  ).toBeNull();
  await selected.press("Enter");
  await selected.press("Escape");
  expect(playback.submissions()).toBe(0);
  await expect
    .poll(() => composer.evaluate((element) => element.clientHeight))
    .toBeGreaterThan(initialHeight);
  await expect(
    page.getByRole("button", { name: en.Agent.run, exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole("region", { name: en.Agent.transcript }),
  ).toBeInViewport();
  await composer.press("End");
  await composer.press("Shift+Enter");
  await expect(composer).toHaveValue(/Line five\n$/);
  const composingEnterAllowed = await composer.evaluate((element) =>
    element.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "Enter",
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  expect(composingEnterAllowed).toBe(true);
  expect(playback.submissions()).toBe(0);
  await composer.press("Enter");
  await expect.poll(playback.submissions).toBe(1);
  expect(playback.sessionRequests).toEqual([{ agentID: researcher.id }]);
});

test("a new chat can start while history requests are still pending", async ({
  page,
}) => {
  const playback = await fixture(page);
  let releaseHistory = () => {};
  const history = new Promise<void>((resolve) => {
    releaseHistory = resolve;
  });
  await page.route(/\/api\/(sessions|runs)(\?|$)/, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await history;
    return route.fallback();
  });
  try {
    await page.goto("/");
    await expect(agentPicker(page, agent.name)).toBeVisible();
    const task = page.getByRole("textbox", { name: en.Agent.task });
    await task.fill(run.task);
    await expect(
      page.getByRole("button", { name: en.Agent.run, exact: true }),
    ).toBeEnabled();
    await task.press("Enter");
    await expect(page).toHaveURL(/\?chat=session_1/);
    await expect.poll(playback.submissions).toBe(1);
  } finally {
    releaseHistory();
  }
});

test("first message, keyboard approval, reconnect and reload preserve the conversation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const playback = await fixture(page);
  await page.goto("/");
  const task = page.getByRole("textbox", { name: en.Agent.task });
  await expect(agentPicker(page, agent.name)).toBeVisible();
  await task.fill(run.task);
  await task.press("Enter");
  await expect(page).toHaveURL(/\?chat=session_1/);
  const approval = page.getByRole("group", { name: en.Agent.approvalTitle });
  await expect(approval).toBeVisible();
  await expect(page.getByText(en.Agent.reconnecting)).toBeVisible();
  const allow = approval.getByRole("button", {
    name: en.RunOutcome.approval.approve,
    exact: true,
  });
  await allow.focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => playback.replies).toEqual([{ reply: "once" }]);
  await expect(
    page.getByRole("article").getByText("Note written.", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: en.Agent.activityLabel }).click();
  const activity = page.getByRole("dialog", { name: en.Agent.activityLabel });
  await expect(activity.getByText("write", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(activity).not.toBeVisible();
  expect(playback.afters).toContain(3);
  expect(playback.submissions()).toBe(1);
  await page.reload();
  await expect(page).toHaveURL(/\?chat=session_1/);
  await expect(
    page.getByRole("article").getByText(run.task, { exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("article").getByText("Note written.", { exact: true }),
  ).toHaveCount(1);
  await page.getByRole("button", { name: en.Shell.openNavigation }).click();
  const history = page.getByRole("dialog", { name: en.Agent.historyLabel });
  await expect(
    history.getByRole("link", { name: session.title }),
  ).toHaveAttribute("aria-current", "page");
  await history.getByRole("link", { name: en.Agent.newChat }).click();
  await expect(
    page.getByRole("heading", { name: en.Agent.newChat, exact: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(
    page.getByRole("article").getByText("Note written.", { exact: true }),
  ).toBeVisible();
  expect(playback.submissions()).toBe(1);
});

test("a definite send rejection retains the draft", async ({ page }) => {
  const playback = await fixture(page, "rejected");
  await page.goto("/");
  const task = page.getByRole("textbox", { name: en.Agent.task });
  await expect(agentPicker(page, agent.name)).toBeVisible();
  await task.fill(run.task);
  await task.press("Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: en.Agent.sendErrorTitle }),
  ).toBeVisible();
  await expect(task).toHaveValue(run.task);
  expect(playback.submissions()).toBe(1);
});

test("checks an ambiguous send without repeating the task", async ({
  page,
}) => {
  const playback = await fixture(page, "dropped");
  await page.goto("/");
  await expect(agentPicker(page, agent.name)).toBeVisible();
  const task = page.getByRole("textbox", { name: en.Agent.task });
  await task.fill(run.task);
  await task.press("Enter");
  await expect(page.getByText(en.Agent.sendUncertain)).toBeVisible();
  await expect(task).toHaveValue(run.task);
  await expect(
    page
      .getByRole("button", { name: en.Agent.run, exact: true })
      .and(page.locator("button:enabled")),
  ).toHaveCount(0);
  await page.getByRole("button", { name: en.Agent.checkSend }).click();
  await expect(page.getByText(en.Agent.checkSendUnconfirmed)).toBeVisible();
  await expect(task).toHaveValue(run.task);
  await expect(
    page.getByRole("button", { name: en.Agent.run, exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("article").getByText(run.task, { exact: true }),
  ).toHaveCount(1);
  expect(playback.submissions()).toBe(1);
});

for (const width of [320, 1280]) {
  test(`question and answer stay readable and aligned at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 568 });
    const pasted = "long_identifier_".repeat(100);
    const columns = Array.from({ length: 24 }, (_, i) => `Column ${i}`);
    await fixture(page);
    await page.route(`**/api/sessions/${session.id}`, (route) =>
      route.fulfill({
        json: {
          session,
          runs: [
            {
              ...run,
              status: "completed",
              finishedAt: time,
              answer: "A short answer.",
            },
            {
              ...run,
              id: "run_2",
              task: `Pasted text\n${pasted}`,
              status: "completed",
              finishedAt: time,
              answer: [
                "A reply with a wide table and code.",
                "",
                `| ${columns.join(" | ")} |`,
                `| ${columns.map(() => "---").join(" | ")} |`,
                `| ${columns.map(() => "Long cell value").join(" | ")} |`,
                "",
                `\`\`\`text\n${pasted}\n\`\`\``,
              ].join("\n"),
            },
          ],
        },
      }),
    );
    await page.goto(`/?chat=${session.id}`);
    const transcript = page.getByRole("region", { name: en.Agent.transcript });
    const short = transcript.getByText(run.task, { exact: true });
    const long = transcript.getByText(`Pasted text ${pasted}`, { exact: true });
    const reply = transcript.getByText("A reply with a wide table and code.");
    await expect(reply).toBeVisible();
    await expect(long).toHaveCSS("white-space", "pre-wrap");
    await expect(long).toHaveCSS("overflow-wrap", "anywhere");
    const [compact, expanded, answer, composer] = await Promise.all([
      short.evaluate((element) =>
        element.parentElement?.getBoundingClientRect().toJSON(),
      ),
      long.evaluate((element) =>
        element.parentElement?.getBoundingClientRect().toJSON(),
      ),
      reply.boundingBox(),
      page.getByRole("textbox", { name: en.Agent.task }).boundingBox(),
    ]);
    if (!compact || !expanded || !answer || !composer)
      throw new Error("Missing message geometry");
    const column = expanded.right - answer.x;
    expect(compact.width).toBeLessThan(column / 2);
    expect(compact.right).toBeCloseTo(expanded.right, 0);
    expect(expanded.width / column).toBeCloseTo(width === 320 ? 0.9 : 0.85, 2);
    expect(expanded.height).toBeGreaterThan(compact.height);
    expect(Math.abs(answer.x - composer.x)).toBeLessThan(20);
    expect(await transcript.evaluate((element) => element.scrollWidth)).toBe(
      await transcript.evaluate((element) => element.clientWidth),
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBe(width);
    const table = transcript.getByRole("table");
    expect(
      await table.evaluate((element) => {
        const container = element.parentElement;
        return !!container && container.scrollWidth > container.clientWidth;
      }),
    ).toBe(true);

    const distanceFromBottom = () =>
      transcript.evaluate(
        (element) =>
          element.scrollHeight - element.clientHeight - element.scrollTop,
      );
    await expect.poll(distanceFromBottom).toBeLessThan(2);
    await transcript.evaluate((element) => {
      element.scrollTop = 0;
    });
    const jump = page.getByRole("button", { name: en.Agent.jumpLatest });
    await expect(jump).toBeVisible();
    await jump.click();
    await expect.poll(distanceFromBottom).toBeLessThan(2);
    await expect(transcript).toBeFocused();
  });
}

test("a completed answer stays available while Activity cannot load", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const longCode = "long_identifier_".repeat(30);
  const answer = [
    "## Note written",
    "1. Review the **note**.\n2. See the [guide](https://example.com/guide).",
    `| Status | Next step |\n| --- | --- |\n| Done | Review ${"wide_column_".repeat(20)} |`,
    `\`\`\`text\n${longCode}\n\`\`\``,
    "[Unsafe scheme](javascript:alert%281%29) [Internal route](/api/agents) [Cleartext](http://example.com/)",
    "![Remote image](https://example.com/tracker.png)",
    '<img src="https://example.com/unsafe.png" alt="Raw image">',
  ].join("\n\n");
  const followUps: unknown[] = [];
  const externalRequests: string[] = [];
  await page.route("https://example.com/**", (route) => {
    externalRequests.push(route.request().url());
    return route.abort();
  });
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/agents") return route.fulfill({ json: [agent] });
    if (path === "/api/sessions")
      return route.fulfill({ json: sessionPage([session]) });
    if (path === `/api/sessions/${session.id}`)
      return route.fulfill({
        json: {
          session,
          runs: [
            {
              ...run,
              status: "completed",
              answer,
              finishedAt: time,
            },
          ],
        },
      });
    if (path === "/api/runs") {
      if (request.method() === "POST") {
        followUps.push(request.postDataJSON());
        return route.fulfill({
          json: {
            ...run,
            id: "run_follow_up",
            status: "completed",
            finishedAt: time,
          },
        });
      }
      return route.fulfill({ json: { items: [], nextCursor: null } });
    }
    return route.abort();
  });
  await page.goto(`/?chat=${session.id}`);
  const article = page.getByRole("article");
  const heading = article.getByRole("heading", {
    name: "Note written",
    level: 2,
  });
  await expect(heading).toBeVisible();
  await expect(article.getByRole("listitem")).toHaveCount(2);
  await expect(
    article.getByRole("table").getByRole("cell", { name: /Review/ }),
  ).toBeVisible();
  const block = article.locator("pre");
  await expect(block).toHaveText(longCode);
  await expect(block).toHaveCSS("white-space", "pre-wrap");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );
  await expect(article.getByRole("link", { name: "guide" })).toHaveAttribute(
    "href",
    "https://example.com/guide",
  );
  await expect(article.getByRole("link")).toHaveCount(1);
  await expect(article.getByText("Unsafe scheme Internal route")).toBeVisible();
  await expect(article.locator("img")).toHaveCount(0);
  expect(externalRequests).toEqual([]);
  const reply = article.getByText("Review the note.");
  const type = await reply.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      size: parseFloat(style.fontSize),
      leading: parseFloat(style.lineHeight),
    };
  });
  expect(type.size).toBe(15);
  expect(type.leading / type.size).toBeGreaterThanOrEqual(1.5);
  expect(
    await heading.evaluate((element) =>
      parseFloat(getComputedStyle(element).fontSize),
    ),
  ).toBeLessThanOrEqual(type.size * 1.125);
  const composer = page.getByRole("textbox", { name: en.Agent.task });
  await composer.fill("A follow-up");
  await expect(
    page.getByRole("button", { name: en.Agent.run, exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: en.Agent.stop }),
  ).not.toBeVisible();
  await composer.press("Enter");
  await expect
    .poll(() => followUps)
    .toEqual([{ sessionID: session.id, task: "A follow-up" }]);
});

test("reloading mid-dispatch requires reviewing the conversation before sending again", async ({
  page,
}) => {
  const playback = await fixture(page, "delayed");
  await page.goto("/");
  await expect(agentPicker(page, agent.name)).toBeVisible();
  const task = page.getByRole("textbox", { name: en.Agent.task });
  await task.fill(run.task);
  await task.press("Enter");
  await expect.poll(playback.submissions).toBe(1);
  await expect(page.getByRole("button", { name: agent.name, exact: true })).toBeDisabled();
  try {
    await page.reload();
    await expect(page.getByText(en.Agent.sendUncertain)).toBeVisible();
    await expect(task).toHaveValue(run.task);
    await expect(
      page.getByRole("button", { name: en.Agent.run, exact: true }),
    ).toBeDisabled();
  } finally {
    playback.completePost();
  }
  await page.getByRole("button", { name: en.Agent.checkSend }).click();
  await expect(
    page.getByRole("article").getByText(run.task, { exact: true }),
  ).toBeVisible();
  expect(playback.submissions()).toBe(1);
});

test("a delegated approval appears after the first child lookup fails", async ({
  page,
}) => {
  const child = {
    ...run,
    id: "run_child",
    sessionID: null,
    parentRunID: run.id,
    agent: "Delegate",
  };
  const delegation: Event.Info[] = [
    events[0],
    {
      runID: run.id,
      time,
      seq: 2,
      type: "tool.called",
      step: 1,
      callID: "call_1",
      tool: "task",
      arguments: "{}",
    },
    {
      runID: run.id,
      time,
      seq: 3,
      type: "subagent.started",
      step: 1,
      callID: "call_1",
      childRunID: child.id,
      agent: child.agent,
    },
  ];
  let lookups = 0;
  let approved = false;
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/agents":
        return route.fulfill({ json: [agent] });
      case "/api/sessions":
        return route.fulfill({ json: sessionPage([session]) });
      case `/api/sessions/${session.id}`:
        return route.fulfill({ json: { session, runs: [run] } });
      case "/api/runs":
        return route.fulfill({ json: { items: [run], nextCursor: null } });
      case `/api/runs/${child.id}`:
        return ++lookups === 1 ? route.abort() : route.fulfill({ json: child });
      case `/api/runs/${child.id}/events`:
        return stream(
          (approved ? events : events.slice(0, 3)).map((event) => ({
            ...event,
            runID: child.id,
          })),
        );
      case `/api/runs/${run.id}/events`:
        return stream(delegation);
      case "/api/permissions/request_1/reply":
        approved = true;
        return route.fulfill({ status: 204 });
      default:
        return route.fulfill({ status: 404 });
    }

    function stream(items: Event.Info[]) {
      const after = Number(url.searchParams.get("after"));
      return route.fulfill({
        contentType: "text/event-stream",
        body: items
          .filter((event) => event.seq > after)
          .map((event) => Sse.encode("event", event, event.seq))
          .join(""),
      });
    }
  });
  await page.goto(`/?chat=${session.id}`);
  const approval = page.getByRole("group", { name: en.Agent.approvalTitle });
  await expect(
    approval.getByText(`${en.Agent.approvalTitle} · Delegate`, { exact: true }),
  ).toBeVisible();
  expect(lookups).toBeGreaterThan(1);
  await approval
    .getByRole("button", { name: en.RunOutcome.approval.approve })
    .click();
  await expect(approval).not.toBeVisible();
});
