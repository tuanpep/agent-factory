import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import { expect, test } from "@playwright/test";
import { AgUi } from "@xone/contracts/ag-ui";
import type { Event } from "@xone/contracts/event";
import { Sse } from "@xone/contracts/sse";

import { agUiBody } from "./ag-ui-stream";
import { sessionPage } from "./api";
import { en } from "./messages";

const time = "2026-01-01T00:00:00.000Z";
const usage = { input: 900, output: 340, total: 1240, cached: 0, cost: 0 };
const agent = {
  id: "agent_1",
  name: "Assistant",
  description: "",
  mode: "primary",
  model: "test",
  tools: [],
};
const run = {
  id: "run_2",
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
  usage,
};
const earlier = {
  ...run,
  id: "run_1",
  task: "Hello",
  status: "completed",
  finishedAt: time,
  answer: "Hi there.",
};
const session = {
  id: run.sessionID,
  agentID: agent.id,
  agent: agent.name,
  title: "Workspace summary",
  createdAt: time,
  updatedAt: time,
  lastRunID: run.id,
};
const code = "bun install\nbun run dev";
const liveText = "The workspace holds **two";
// Bold text that has not closed yet never shows its markers.
const shownLiveText = liveText.replace("**", "");
const answer = [
  "The workspace holds **two files**.",
  "| File | Purpose |\n| --- | --- |\n| `README.md` | Overview |\n| `tasks.md` | Task list |",
  `Start it with:\n\n\`\`\`sh\n${code}\n\`\`\``,
  "Want me to draft the next task?",
].join("\n\n");
const liveAnswer = answer.slice(0, answer.lastIndexOf(" the next task?"));
const largeFirstChunk =
  "A long opening paragraph can arrive in the very first network batch. Every word should be available before any follow-up chunk arrives. " +
  liveText;

const base = { runID: run.id, time };
const call = (
  seq: number,
  callID: string,
  tool: string,
  args: object,
  output: string,
  isError = false,
  durationMs = 12,
): Event.Info[] => [
  {
    ...base,
    seq,
    type: "tool.called",
    step: 1,
    callID,
    tool,
    arguments: JSON.stringify(args),
  },
  {
    ...base,
    seq: seq + 1,
    type: "tool.finished",
    step: 1,
    callID,
    tool,
    output,
    isError,
    durationMs,
  },
];
const working: Event.Info[] = [
  {
    ...base,
    seq: 1,
    type: "step.finished",
    step: 1,
    text: "I'll look at the files first.",
    finishReason: "tool_calls",
    usage: null,
  },
  ...call(2, "c1", "list_files", {}, "README.md\ntasks.md"),
  ...call(4, "c2", "read_file", { path: "README.md" }, "# Overview"),
  ...call(
    6,
    "c3",
    "http_fetch",
    { url: "https://example.com/" },
    "Timed out",
    true,
    5230,
  ),
];
const finished: Event.Info[] = [
  {
    ...base,
    seq: 8,
    type: "step.finished",
    step: 2,
    text: answer,
    finishReason: "stop",
    usage: null,
  },
  {
    ...base,
    seq: 9,
    type: "run.finished",
    status: "completed",
    answer,
    steps: 2,
    toolCalls: 3,
    toolErrors: 1,
    usage,
  },
];

async function replyStream() {
  let stream: ServerResponse | undefined;
  const translator = AgUi.translator(run);
  let expansion = 0;
  const emit = (event: Event.Streamed) => {
    for (const item of translator.push(event)) {
      if (!("seq" in event)) {
        stream?.write(Sse.encode("event", item));
        continue;
      }
      expansion += 1;
      stream?.write(Sse.encode("event", item, expansion));
    }
  };
  const server = createServer((_, response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.flushHeaders();
    stream = response;
  }).listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    ready: () => expect.poll(() => stream !== undefined).toBe(true),
    write(...events: Event.Info[]) {
      for (const event of events) emit(event);
    },
    delta(delta: string) {
      emit({ runID: run.id, type: "text.delta", step: 2, delta });
    },
    [Symbol.dispose]() {
      server.closeAllConnections();
      server.close();
    },
  };
}

test("a reply streams in place, folds its steps and offers icon actions", async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  using source = await replyStream();
  const clockStart = new Date(time);
  await page.clock.install({ time: clockStart });
  await page.addInitScript((id) => {
    const stream = `#run-${id} [data-streaming]`;
    const snapshots: string[][] = [];
    const faded: string[] = [];
    let firstWord: Element | undefined;
    let firstAnimation: Animation | undefined;
    document.addEventListener("animationstart", (event) => {
      const word = event.target;
      if (
        !(word instanceof Element) ||
        !word.matches(`${stream} [data-stream-word]`)
      )
        return;
      faded.push(word.textContent ?? "");
      document.documentElement.dataset.fadedReplyWords = faded.join("\n");
    });
    new MutationObserver(() => {
      const paragraphs = document.querySelectorAll(`${stream} p`);
      const first = paragraphs[0]?.textContent;
      if (!first) return;
      const texts = [first, paragraphs[paragraphs.length - 1].textContent];
      if (JSON.stringify(texts) === JSON.stringify(snapshots.at(-1))) return;
      snapshots.push(texts);
      document.documentElement.dataset.replySnapshots =
        JSON.stringify(snapshots);
      if (!firstWord) {
        firstWord = [
          ...document.querySelectorAll(`${stream} [data-stream-word]`),
        ].find((word) => word.textContent === "workspace");
        firstAnimation = firstWord?.getAnimations()[0];
        if (firstAnimation) {
          firstAnimation.pause();
          firstAnimation.currentTime = 50;
        }
        if (firstWord)
          document.documentElement.dataset.firstFade = firstAnimation
            ? "paused"
            : "missing";
      } else if (document.documentElement.dataset.firstFade === "paused") {
        document.documentElement.dataset.firstFade =
          firstWord?.isConnected &&
          firstAnimation &&
          firstWord.getAnimations().includes(firstAnimation) &&
          firstAnimation.currentTime === 50
            ? "preserved"
            : "replaced";
        firstAnimation?.play();
      }
    }).observe(document, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  }, run.id);
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/agents":
        return route.fulfill({ json: [agent] });
      case "/api/sessions":
        return route.fulfill({ json: sessionPage([session]) });
      case `/api/sessions/${session.id}`:
        return route.fulfill({ json: { session, runs: [earlier, run] } });
      case "/api/runs":
        return route.fulfill({ json: { items: [], nextCursor: null } });
      case `/api/runs/${run.id}/artifacts`:
      case `/api/runs/${earlier.id}/artifacts`:
        return route.fulfill({ json: [] });
      case `/api/runs/${earlier.id}/ag-ui`:
        return route.fulfill({
          contentType: "text/event-stream",
          body: agUiBody(
            earlier,
            [...working, ...finished].map((event) => ({
              ...event,
              runID: earlier.id,
              ...(event.type === "run.finished"
                ? { answer: earlier.answer }
                : {}),
            })),
          ),
        });
      case `/api/runs/${run.id}/ag-ui`:
        return route.continue({ url: source.url + url.pathname });
      default:
        return route.fulfill({ status: 404 });
    }
  });
  await page.goto(`/?chat=${session.id}`);
  const card = page.locator(`#run-${run.id}`);
  const previous = page.locator(`#run-${earlier.id}`);
  const stream = card.locator("[data-streaming]");
  const fading = stream.locator("[data-stream-word]");

  await expect(card.getByRole("button", { name: en.Agent.stop })).toBeVisible();
  await expect(stream).toHaveCount(0);
  await source.ready();
  source.write(...working);
  await page.clock.pauseAt(clockStart.getTime() + 60_000);
  source.delta(liveText);
  await expect(async () => {
    await page.clock.runFor(16);
    expect(
      await page.locator("html").getAttribute("data-first-fade"),
    ).not.toBeNull();
  }).toPass({ timeout: 10_000, intervals: [50] });
  await expect(previous.getByText(earlier.answer)).toBeVisible();
  await expect(previous.getByText(en.Agent.aiGenerated)).toBeVisible();
  await expect(page.getByRole("note")).toHaveText(en.Agent.aiDisclosure);
  await expect(previous.locator("[data-stream-word]")).toHaveCount(0);
  await expect(
    card.getByRole("button", { name: en.Agent.copyAnswer }),
  ).toHaveCount(0);
  await expect(card.getByRole("button", { name: en.Agent.stop })).toBeVisible();

  // Both deltas travel over the same open SSE response. The second is one large burst.
  source.delta(liveAnswer.slice(liveText.length));
  await expect(async () => {
    await page.clock.runFor(160);
    expect(
      await stream.getByText("Want me to draft", { exact: true }).count(),
    ).toBe(1);
  }).toPass({ timeout: 10_000, intervals: [50] });
  await expect(
    stream.getByText("Want me to draft", { exact: true }),
  ).toBeVisible();
  const snapshots: string[][] = JSON.parse(
    (await page.locator("html").getAttribute("data-reply-snapshots")) ?? "[]",
  );
  // The burst appears over many updates, and raw markdown is never one of them.
  expect(snapshots.length).toBeGreaterThan(5);
  expect(snapshots.flat().filter((text) => /[*|`]/.test(text))).toEqual([]);
  expect(snapshots.at(-1)).toEqual([
    "The workspace holds two files.",
    "Want me to draft",
  ]);
  await expect(page.locator("html")).toHaveAttribute(
    "data-first-fade",
    "preserved",
  );
  const fadeLog = page.locator("html");
  await expect(fadeLog).toHaveAttribute("data-faded-reply-words", /^files$/m);
  const fadedWords = (
    await fadeLog.getAttribute("data-faded-reply-words")
  )?.split("\n");
  expect(fadedWords?.filter((word) => word === "workspace")).toHaveLength(1);
  await expect(fading.filter({ hasText: /^two$/ })).toHaveCount(0);
  await expect(stream.locator("strong")).toHaveText("two files");
  await expect(stream.locator("code [data-stream-word]")).toHaveCount(0);
  await expect(stream.locator("pre code")).toHaveText(`${code}\n`);
  await expect(stream.locator("table code")).toHaveText([
    "README.md",
    "tasks.md",
  ]);

  await page.clock.runFor(250);
  await expect(fading).toHaveCount(0);

  await page.emulateMedia({ reducedMotion: "reduce" });
  source.delta(" something");
  await expect(async () => {
    await page.clock.runFor(16);
    expect(await fading.filter({ hasText: /^something$/ }).count()).toBe(1);
  }).toPass({ timeout: 5_000, intervals: [500] });
  await expect(stream.locator("p").last()).toHaveText(
    "Want me to draft something",
  );
  await expect(fading.filter({ hasText: /^something$/ })).toHaveCSS(
    "animation-name",
    "none",
  );

  await page.clock.resume();
  source.write(...finished);
  await expect(card.getByText("Want me to draft the next task?")).toBeVisible();
  await expect(
    card.locator("[data-streaming], [data-stream-word]"),
  ).toHaveCount(0);
  await expect(card.locator("strong")).toHaveText("two files");
  await expect(card.getByRole("table")).toBeVisible();
  await expect(previous.getByText(earlier.answer)).toBeVisible();
  await expect(card.getByText("The workspace holds")).toHaveCount(1);
  await expect(card.getByRole("button", { name: en.Agent.stop })).toHaveCount(
    0,
  );

  const steps = card.getByRole("button", { name: /list_files/ });
  await expect(steps).toHaveText(
    "Used list_files, read_file, http_fetch1 not completed",
  );
  await expect(steps).toHaveAttribute("aria-expanded", "false");
  await expect(card.getByText("I'll look at the files first.")).toBeHidden();
  await steps.click();
  await expect(card.getByText("I'll look at the files first.")).toBeVisible();
  await expect(card.getByText("https://example.com/")).toBeVisible();
  await expect(card.getByLabel(en.RunOutcome.callState.unknown)).toBeVisible();
  await expect(card.getByText("5.2 s")).toBeVisible();

  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  const copyCode = card.getByRole("button", { name: en.Agent.copyCode });
  await copyCode.click();
  expect((await clipboard()).replaceAll("\r\n", "\n")).toBe(code);
  // The button says "Copied" for a moment, then offers to copy again.
  await expect(copyCode).toHaveCount(0);
  await expect(copyCode).toBeVisible();
  const copy = card.getByRole("button", { name: en.Agent.copyAnswer });
  await expect(copy).toHaveText("");
  await copy.hover();
  await expect(
    page.getByRole("tooltip", { name: en.Agent.copyAnswer }),
  ).toBeVisible();
  await copy.click();
  expect((await clipboard()).replaceAll("\r\n", "\n")).toBe(answer);
  await expect(
    card.getByRole("button", { name: en.Agent.copied }),
  ).toBeVisible();

  // The latest reply keeps its actions in view; an earlier one shows them on hover or focus.
  const actions = (id: string) =>
    page
      .locator(`#run-${id}`)
      .getByRole("button", { name: en.Agent.activityLabel })
      .locator("..");
  await page.getByRole("textbox", { name: en.Agent.task }).hover();
  await expect(actions(run.id)).toHaveCSS("opacity", "1");
  await expect(actions(earlier.id)).toHaveCSS("opacity", "0");
  await page
    .locator(`#run-${earlier.id}`)
    .getByRole("button", { name: en.Agent.activityLabel })
    .focus();
  await expect(actions(earlier.id)).toHaveCSS("opacity", "1");

  // A long line of steps is cut short instead of widening the conversation.
  await page.setViewportSize({ width: 320, height: 568 });
  for (const part of [card, steps]) {
    await expect
      .poll(async () => {
        const box = await part.boundingBox();
        return box && box.x + box.width;
      })
      .toBeLessThanOrEqual(320);
  }
});

test("fresh large text fades but buffered text does not replay when reopened", async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  using source = await replyStream();
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    switch (path) {
      case "/api/agents":
        return route.fulfill({ json: [agent] });
      case "/api/sessions":
        return route.fulfill({ json: sessionPage([session]) });
      case `/api/sessions/${session.id}`:
        return route.fulfill({ json: { session, runs: [run] } });
      case "/api/runs":
        return route.fulfill({ json: { items: [], nextCursor: null } });
      case `/api/runs/${run.id}/artifacts`:
        return route.fulfill({ json: [] });
      case `/api/runs/${run.id}/ag-ui`:
        return route.continue({ url: source.url + path });
      default:
        return route.fulfill({ status: 404 });
    }
  });
  await page.addInitScript((id) => {
    document.addEventListener("animationstart", (event) => {
      if (
        event.target instanceof Element &&
        event.target.matches(`#run-${id} [data-stream-word]`)
      ) {
        document.documentElement.dataset.replyFaded = "true";
      }
    });
  }, run.id);
  await page.goto(`/?chat=${session.id}`);
  const card = page.locator(`#run-${run.id}`);
  await expect(card.getByRole("button", { name: en.Agent.stop })).toBeVisible();
  await source.ready();
  source.delta(largeFirstChunk);
  await expect(card.locator("[data-streaming] p")).toHaveText(
    largeFirstChunk.replace("**", ""),
  );
  await expect(page.locator("html")).toHaveAttribute(
    "data-reply-faded",
    "true",
  );

  // A retry clears the large reply; the next attempt has only a short buffer.
  source.write({
    ...base,
    seq: 1,
    type: "model.retried",
    step: 2,
    attempt: 2,
    delayMs: 0,
    reason: "rate_limit",
    message: "Retry",
  });
  source.delta(liveText);
  await expect(card.locator("[data-streaming] p")).toHaveText(shownLiveText);
  await page.getByRole("link", { name: en.Agent.newChat }).click();
  await expect(card).toHaveCount(0);
  await page.evaluate(() => {
    delete document.documentElement.dataset.replyFaded;
  });
  await page.goBack();
  await expect(card.locator("[data-streaming] p")).toHaveText(shownLiveText);
  await expect(card.locator("[data-stream-word]")).toHaveCount(0);
  source.delta(" files**.");
  await expect(card.locator("strong")).toHaveText("two files");
  await expect(page.locator("html")).toHaveAttribute(
    "data-reply-faded",
    "true",
  );
});
