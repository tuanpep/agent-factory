import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import type { Event } from "@xone/contracts/event";
import { Sse } from "@xone/contracts/sse";

import { sessionPage } from "./api";
import { en } from "./messages";

test("artifact previews and downloads preserve the conversation and draft", async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  const time = "2026-01-01T00:00:00.000Z";
  const usage = { input: 0, output: 0, total: 0, cached: 0, cost: 0 };
  const agent = {
    id: "agt_artifact",
    name: "Assistant",
    description: "",
    mode: "primary",
    model: "test",
    tools: [],
  };
  const run = {
    id: "run_output",
    sessionID: "session_output",
    agentID: agent.id,
    agent: agent.name,
    task: "Write a report",
    model: "test",
    parentRunID: null,
    status: "running",
    createdAt: time,
    finishedAt: null,
    answer: null,
    steps: 0,
    toolCalls: 0,
    toolErrors: 0,
    usage,
  };
  const session = {
    id: run.sessionID,
    agentID: agent.id,
    agent: agent.name,
    title: run.task,
    createdAt: time,
    updatedAt: time,
    lastRunID: run.id,
  };
  const bytes =
    "# Résumé\r\n\r\n- **First item**\r\n\r\n<div>Raw HTML</div>\r\n";
  const artifact = {
    id: "art_from_api",
    filename: "résumé.md",
    mediaType: "text/plain; charset=utf-8",
    sizeBytes: Buffer.byteLength(bytes),
    version: 1,
    createdAt: time,
  };
  const listPath = `/api/runs/${run.id}/artifacts`;
  const downloadPath = `${listPath}/${artifact.id}/download`;
  let ready = false;
  let finished = false;
  let listUnavailable = false;
  let downloadUnavailable = true;
  let release = () => {};
  const listed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const events: Event.Info[] = [
    {
      type: "tool.called",
      runID: run.id,
      seq: 1,
      time,
      step: 1,
      callID: "c1",
      tool: "write_file",
      arguments: "{}",
    },
    {
      type: "tool.finished",
      runID: run.id,
      seq: 2,
      time,
      step: 1,
      callID: "c1",
      tool: "write_file",
      output: "untrusted output with a different ID",
      isError: false,
      durationMs: 10,
    },
    {
      type: "run.finished",
      runID: run.id,
      seq: 3,
      time,
      status: "completed",
      answer: "Done",
      steps: 1,
      toolCalls: 1,
      toolErrors: 0,
      usage,
    },
  ];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/agents":
        return route.fulfill({ json: [agent] });
      case "/api/runs":
        return route.fulfill({ json: { items: [], nextCursor: null } });
      case "/api/sessions":
        return route.fulfill({ json: sessionPage([session]) });
      case `/api/sessions/${session.id}`:
        return route.fulfill({
          json: {
            session,
            runs: [
              finished
                ? {
                    ...run,
                    status: "completed",
                    finishedAt: time,
                    answer: "Done",
                  }
                : run,
            ],
          },
        });
      case listPath: {
        if (listUnavailable)
          return route.fulfill({
            status: 502,
            json: { error: { code: "upstream", message: "Test outage" } },
          });
        const response = await route.fulfill({ json: ready ? [artifact] : [] });
        release();
        return response;
      }
      case downloadPath:
        if (downloadUnavailable)
          return route.fulfill({
            status: 502,
            json: { error: { code: "upstream", message: "Test outage" } },
          });
        return route.fulfill({
          contentType: "application/octet-stream",
          headers: {
            "Content-Disposition":
              "attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.md",
          },
          body: bytes,
        });
      case `/api/runs/${run.id}/events`: {
        await listed;
        const after = Number(url.searchParams.get("after"));
        ready = true;
        return route.fulfill({
          contentType: "text/event-stream",
          body: events
            .filter((event) => event.seq > after && (finished || event.seq < 3))
            .map((event) => Sse.encode("event", event, event.seq))
            .join(""),
        });
      }
      default:
        return route.fulfill({ status: 404 });
    }
  });

  await page.goto(`/?chat=${session.id}`);
  const card = page.locator(`#run-${run.id}`);
  const link = card.getByRole("button", {
    name: en.Agent.downloadArtifactNamed.replace(
      "{filename}",
      artifact.filename,
    ),
  });
  await expect(link).toBeVisible();
  await expect(card.getByRole("button", { name: en.Agent.stop })).toBeVisible();

  finished = true;
  await expect(card.getByText("Done")).toBeVisible();
  listUnavailable = true;
  await page.reload();
  const retry = card.getByRole("button", { name: en.Agent.retryArtifacts });
  await expect(retry).toBeVisible();
  listUnavailable = false;
  await retry.click();
  await expect(link).toBeVisible();
  const task = page.getByRole("textbox", { name: en.Agent.task });
  await task.fill("Unsent text");
  const conversationUrl = page.url();
  const view = card.getByRole("button", {
    name: en.Agent.viewArtifactNamed.replace("{filename}", artifact.filename),
  });
  await page.setViewportSize({ width: 375, height: 667 });
  await view.focus();
  await page.keyboard.press("Enter");
  const preview = page.getByRole("dialog", { name: artifact.filename });
  await expect(preview.getByRole("alert")).toHaveText(
    en.Agent.artifactPreviewFailed,
  );
  downloadUnavailable = false;
  const downloads: string[] = [];
  page.on("download", (download) =>
    downloads.push(download.suggestedFilename()),
  );
  await preview
    .getByRole("button", { name: en.Agent.retry, exact: true })
    .click();
  await expect(
    preview.getByRole("heading", { name: "Résumé", level: 1 }),
  ).toBeVisible();
  await expect(preview.getByRole("listitem")).toHaveText("First item");
  await expect(preview.getByText("Raw HTML")).toHaveCount(0);
  expect(downloads).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  await expect(view).toBeFocused();
  await expect(page).toHaveURL(conversationUrl);
  await expect(task).toHaveValue("Unsent text");
  await page.setViewportSize({ width: 1280, height: 720 });
  downloadUnavailable = true;
  await link.click();
  await expect(card.getByRole("alert")).toHaveText(
    en.Agent.artifactDownloadFailed,
  );
  await expect(page).toHaveURL(conversationUrl);
  await expect(task).toHaveValue("Unsent text");
  downloadUnavailable = false;
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    link.click(),
  ]);
  expect(download.suggestedFilename()).toBe(artifact.filename);
  expect(await readFile(await download.path(), "utf8")).toBe(bytes);
  await expect(card.getByRole("alert")).toHaveCount(0);
});
