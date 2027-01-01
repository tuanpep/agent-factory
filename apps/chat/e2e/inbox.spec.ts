import { expect, test, type Page, type Route } from "@playwright/test";

import { en, vi } from "./messages";
import { chooseEnglish } from "./settings";

const later = new Date(Date.now() + 3_600_000).toISOString();
const time = "2026-01-01T00:00:00.000Z";
const sharedRun = "run_shared";
const recipientID = "usr_00000000-0000-7000-8000-000000000001";
const agentID = "agt_00000000-0000-7000-8000-000000000001";

function inboxID(n: number) {
  return `ibx_00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
}

function wait(
  id: string,
  kind: "approval" | "question" | "connection",
  tool: string,
  request: Record<string, unknown>,
  runID = `run_${id}`,
) {
  return {
    id,
    runID,
    step: 1,
    callID: `call_${id}`,
    attempt: 1,
    kind,
    tool,
    request,
    schema: { type: "object" },
    actions:
      kind === "connection"
        ? ["rejected"]
        : kind === "question"
          ? ["answer"]
          : ["once", "always", "reject"],
    expiresAt: later,
    createdAt: time,
    status: "pending" as string,
    decision: undefined as { action?: string; at: string } | undefined,
  };
}

function item(
  id: string,
  kind: "approval" | "question" | "connection",
  source: ReturnType<typeof wait>,
  sessionID: string,
) {
  return {
    id: inboxID(Number(id)),
    recipientID,
    kind,
    sourceKind: "wait",
    sourceID: source.id,
    runID: source.runID,
    sessionID,
    agentID,
    agent: "assistant",
    createdAt: time,
    expiresAt: later,
    wait: source,
  };
}

async function inboxFixture(page: Page) {
  const approval = wait(
    "per_1",
    "approval",
    "write_file",
    {
      resources: ["note.md"],
      arguments: '{"filename":"note.md"}',
      effect: "unsafe",
    },
    sharedRun,
  );
  const second = wait(
    "per_2",
    "approval",
    "write_file",
    {
      resources: ["other.md"],
      arguments: '{"filename":"other.md"}',
      effect: "unsafe",
    },
    sharedRun,
  );
  const rejected = wait(
    "per_3",
    "approval",
    "write_file",
    {
      resources: ["third.md"],
      arguments: '{"filename":"third.md"}',
      effect: "unsafe",
    },
    sharedRun,
  );
  const instructed = wait(
    "per_4",
    "approval",
    "write_file",
    {
      resources: ["fourth.md"],
      arguments: '{"filename":"fourth.md"}',
      effect: "unsafe",
    },
    sharedRun,
  );
  const question = wait("ask_1", "question", "ask_user", {
    question: "Which file?",
    choices: ["note.md", "other.md"],
  });
  const connection = wait("con_1", "connection", "orders_get", {
    id: "con_1",
    runID: "run_con_1",
    callID: "call_con_1",
    tool: "orders_get",
    toolboxID: "tbx_00000000-0000-7000-8000-000000000001",
    toolbox: "orders",
    authSchemeID: "orders_auth",
    arguments: "{}",
  });
  const waits = new Map(
    [approval, second, rejected, instructed, question, connection].map(
      (entry) => [entry.id, entry],
    ),
  );
  let items = [
    item("1", "approval", approval, "session_1"),
    item("2", "approval", second, "session_1"),
    item("5", "approval", rejected, "session_1"),
    item("6", "approval", instructed, "session_1"),
    item("3", "question", question, "session_2"),
    item("4", "connection", connection, "session_3"),
  ];
  const replies: unknown[] = [];

  const fulfill = (route: Route, json: unknown, status = 200) =>
    route.fulfill({ status, json });

  const close = (
    id: string,
    status: "denied" | "resolved" | "expired",
    action?: string,
  ) => {
    const found = waits.get(id);
    if (!found) return;
    found.status = status;
    if (action) found.decision = { action, at: time };
    items = items.filter((entry) => entry.sourceID !== id);
  };

  await page.route("**/api/inbox**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/inbox/count")
      return fulfill(route, { waiting: items.length, unread: items.length });
    if (url.pathname.endsWith("/read")) {
      const id = url.pathname.split("/").at(-2);
      const found = items.find((entry) => entry.id === id);
      return found
        ? fulfill(route, { ...found, readAt: time })
        : fulfill(
            route,
            { error: { code: "not_found", message: "missing" } },
            404,
          );
    }
    if (url.searchParams.get("kind") === "result")
      return fulfill(route, {
        items: [
          {
            id: inboxID(9),
            recipientID,
            kind: "result",
            sourceKind: "run",
            sourceID: "run_done",
            runID: "run_done",
            sessionID: "session_done",
            agent: "assistant",
            createdAt: time,
          },
        ],
        total: 1,
      });
    return fulfill(route, { items, total: items.length });
  });
  await page.route("**/api/permissions/*/reply", async (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-2) ?? "";
    const found = waits.get(id);
    if (!found || found.status !== "pending")
      return fulfill(
        route,
        { error: { code: "not_found", message: "missing" } },
        404,
      );
    replies.push(route.request().postDataJSON());
    const body = route.request().postDataJSON() as { reply?: string };
    close(id, body.reply === "reject" ? "denied" : "resolved", body.reply);
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/api/runs/*/input", async (route) => {
    replies.push(route.request().postDataJSON());
    close("ask_1", "resolved", "answer");
    return route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/api/waits/*/reply", async (route) => {
    replies.push(route.request().postDataJSON());
    close("con_1", "denied", "rejected");
    return fulfill(route, waits.get("con_1"));
  });
  await page.route("**/api/waits/*", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    const found = waits.get(id);
    return found
      ? fulfill(route, found)
      : fulfill(
          route,
          { error: { code: "not_found", message: "missing" } },
          404,
        );
  });

  return {
    replies,
    expire() {
      for (const entry of [...items]) close(entry.sourceID, "expired");
    },
    answerElsewhere() {
      close("per_1", "denied", "reject");
    },
  };
}

test("answers waiting requests from the inbox", async ({
  page,
  context,
  baseURL,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await inboxFixture(page);
  await page.goto("/inbox");
  await expect(
    page.getByRole("heading", { name: vi.Inbox.title }),
  ).toBeVisible();
  await expect(page.getByText(vi.Inbox.changes).first()).toBeVisible();
  await expect(
    page.getByRole("link", { name: vi.Inbox.openConversation }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(
      vi.Inbox.group.replace("{count}", "4").replace("{agent}", "assistant"),
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: vi.Inbox.results }),
  ).toBeVisible();

  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL! }]);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: en.Inbox.title }),
  ).toBeVisible();

  const first = page
    .getByRole("group", { name: en.RunOutcome.approval.title })
    .first();
  await first
    .getByRole("button", { name: en.RunOutcome.approval.approve })
    .click();
  await expect.poll(() => fixture.replies).toContainEqual({ reply: "once" });
  await expect(
    page.getByRole("group", { name: en.RunOutcome.approval.title }),
  ).toHaveCount(3);

  const next = page
    .getByRole("group", { name: en.RunOutcome.approval.title })
    .first();
  await next
    .getByRole("button", { name: en.RunOutcome.approval.change })
    .click();
  await next
    .getByRole("textbox", { name: en.RunOutcome.approval.editArguments })
    .fill('{"filename":"changed.md"}');
  await next
    .getByRole("button", { name: en.RunOutcome.approval.checkEdit })
    .click();
  await expect
    .poll(() => fixture.replies)
    .toContainEqual({
      reply: "once",
      edit: { arguments: '{"filename":"changed.md"}' },
    });
  await expect(
    page.getByRole("group", { name: en.RunOutcome.approval.title }),
  ).toHaveCount(2);

  const reject = page
    .getByRole("group", { name: en.RunOutcome.approval.title })
    .first();
  await reject
    .getByRole("button", { name: en.RunOutcome.approval.reject })
    .click();
  await reject
    .getByRole("textbox", { name: en.RunOutcome.approval.feedbackLabel })
    .fill("Use notes.md");
  await reject
    .getByRole("button", { name: en.RunOutcome.approval.sendReject })
    .click();
  await expect
    .poll(() => fixture.replies)
    .toContainEqual({
      reply: "reject",
      message: "Use notes.md",
    });
  await expect(
    page.getByRole("group", { name: en.RunOutcome.approval.title }),
  ).toHaveCount(1);

  const change = page
    .getByRole("group", { name: en.RunOutcome.approval.title })
    .first();
  await change
    .getByRole("button", { name: en.RunOutcome.approval.change })
    .click();
  await change
    .getByRole("textbox", { name: en.RunOutcome.approval.instruction })
    .fill("Write notes.md instead");
  await change
    .getByRole("button", { name: en.RunOutcome.approval.sendChange })
    .click();
  await expect
    .poll(() => fixture.replies)
    .toContainEqual({
      reply: "reject",
      message: "Write notes.md instead",
    });
  await expect(
    page.getByRole("group", { name: en.RunOutcome.approval.title }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: "note.md" }).click();
  await expect
    .poll(() => fixture.replies)
    .toContainEqual({
      requestID: "ask_1",
      answer: "note.md",
    });

  await page.getByRole("button", { name: en.Inbox.rejectConnection }).click();
  await expect
    .poll(() => fixture.replies)
    .toContainEqual({ action: "rejected" });
  await expect(page.getByText(en.Inbox.empty)).toBeVisible();
});

test("shows an expired request and a request someone already answered", async ({
  page,
  context,
  baseURL,
}) => {
  const fixture = await inboxFixture(page);
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL! }]);
  await page.goto("/inbox");
  await expect(
    page.getByRole("group", { name: en.RunOutcome.approval.title }).first(),
  ).toBeVisible();
  fixture.answerElsewhere();
  await expect(page.getByText(en.Inbox.alreadyAnswered)).toBeVisible({
    timeout: 5000,
  });
  fixture.expire();
  await expect(page.getByText(en.Inbox.expired)).toBeVisible({ timeout: 5000 });
  await expect(page.getByText(en.Inbox.empty)).toBeVisible({ timeout: 5000 });
});

test("shows the inbox count in the menu", async ({ page }) => {
  await inboxFixture(page);
  await page.goto("/");
  await chooseEnglish(page, vi);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("link", {
      name: en.Agent.inboxCount.replace("{count}", "6"),
    }),
  ).toBeVisible();
});
