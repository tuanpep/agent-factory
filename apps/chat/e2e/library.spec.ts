import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";
import type { Artifact } from "@xone/contracts/artifact";

import { sessionPage } from "./api";
import { en } from "./messages";

const time = "2026-01-01T00:00:00.000Z";
const agent = {
  id: "agent_library",
  name: "Assistant",
  description: "",
  mode: "primary",
  model: "test",
  tools: [],
};
const researcher = {
  ...agent,
  id: "agent_research",
  name: "Researcher",
  description: "Compares sources and summarizes findings.",
  mode: "all",
};
const bytes = "# report\r\n";
const entry: Artifact.Entry = {
  id: "art_report",
  filename: "report.md",
  mediaType: "text/plain; charset=utf-8",
  sizeBytes: Buffer.byteLength(bytes),
  version: 1,
  createdAt: time,
  runID: "run_report",
  agent: agent.name,
  sessionID: "session_report",
};
const reportChat = {
  id: "session_report",
  agentID: agent.id,
  agent: agent.name,
  title: "Report chat",
  createdAt: time,
  updatedAt: time,
  lastRunID: null,
};
const researchChat = {
  ...reportChat,
  id: "session_research",
  agentID: researcher.id,
  agent: researcher.name,
  title: "Research notes",
};

test("library has recents, artifacts and chats tabs with search, filters and download", async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  let release = () => {};
  const listed = new Promise<void>((resolve) => {
    release = resolve;
  });
  let artifactsAvailable = false;
  const artifactRequests: URL[] = [];
  const sessionRequests: URL[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    switch (url.pathname) {
      case "/api/agents":
        return route.fulfill({ json: [agent, researcher] });
      case "/api/runs":
        return route.fulfill({ json: { items: [], nextCursor: null } });
      case "/api/sessions": {
        sessionRequests.push(url);
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const agentIDs = (url.searchParams.get("agentIDs") ?? "")
          .split(",")
          .filter(Boolean);
        const matching = [reportChat, researchChat].filter(
          (item) =>
            (!q ||
              item.title.toLowerCase().includes(q) ||
              item.agent.toLowerCase().includes(q)) &&
            (!agentIDs.length || agentIDs.includes(item.agentID)),
        );
        return route.fulfill({ json: sessionPage(matching) });
      }
      case `/api/sessions/${researchChat.id}`:
        return route.fulfill({ json: { session: researchChat, runs: [] } });
      case "/api/artifacts": {
        artifactRequests.push(url);
        if (!artifactsAvailable)
          return route.fulfill({
            status: 502,
            json: { error: { code: "upstream", message: "Test outage" } },
          });
        await listed;
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const items =
          q && !entry.filename.toLowerCase().includes(q) ? [] : [entry];
        return route.fulfill({ json: { items, total: items.length } });
      }
      case `/api/runs/${entry.runID}/artifacts/${entry.id}/download`:
        return route.fulfill({
          contentType: "application/octet-stream",
          headers: {
            "Content-Disposition": `attachment; filename*=UTF-8''${entry.filename}`,
          },
          body: bytes,
        });
      default:
        return route.fulfill({ status: 404 });
    }
  });

  await page.goto("/");
  await page.getByRole("link", { name: en.Agent.library, exact: true }).click();
  await expect(page).toHaveURL(/view=library/);
  await expect(
    page.getByRole("heading", { level: 1, name: en.Agent.library }),
  ).toBeVisible();
  for (const tab of [
    en.Agent.libraryRecents,
    en.Agent.libraryArtifacts,
    en.Agent.libraryChats,
  ])
    await expect(page.getByRole("tab", { name: tab })).toBeVisible();

  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert).toContainText(en.Agent.libraryError);
  artifactsAvailable = true;
  await alert.getByRole("button", { name: en.Agent.retry }).click();
  const loading = page.getByRole("main").getByRole("status");
  await expect(loading).toContainText(en.Agent.loadingLibrary);
  release();
  await expect(loading).toHaveCount(0);
  const main = page.getByRole("main");
  await expect(main.getByText(reportChat.title)).toBeVisible();
  const download = main.getByRole("button", {
    name: en.Agent.downloadArtifactNamed.replace("{filename}", entry.filename),
  });
  const view = main.getByRole("button", {
    name: en.Agent.viewArtifactNamed.replace("{filename}", entry.filename),
  });
  await expect(view).toContainText(entry.filename);
  await expect(view).toContainText(`${agent.name} · 10 B`);
  await expect(view.getByText(en.Agent.aiGeneratedFile)).toBeVisible();

  await page.getByRole("tab", { name: en.Agent.libraryArtifacts }).click();
  await expect(download).toBeVisible();
  const search = main.getByRole("searchbox", { name: en.Agent.search });
  await search.fill("missing");
  await expect(main.getByText(en.Agent.noArtifacts)).toBeVisible();
  await search.fill("report");
  await view.click();
  const preview = page.getByRole("dialog", { name: entry.filename });
  await expect(
    preview.getByRole("heading", { name: "report", level: 1 }),
  ).toBeVisible();
  await preview
    .getByRole("button", { name: en.Agent.closeArtifactPreview })
    .click();
  await expect(view).toBeFocused();
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    download.click(),
  ]);
  expect(file.suggestedFilename()).toBe(entry.filename);
  expect(await readFile(await file.path(), "utf8")).toBe(bytes);

  await search.fill("");
  await page.getByRole("tab", { name: en.Agent.libraryChats }).click();
  await expect(main.getByText(reportChat.title)).toBeVisible();
  await expect(main.getByText(researchChat.title)).toBeVisible();
  await main.getByRole("combobox", { name: en.Agent.filterByAgent }).click();
  await page.getByRole("option", { name: researcher.name }).click();
  await expect(main.getByText(researchChat.title)).toBeVisible();
  await expect(main.getByText(reportChat.title)).toHaveCount(0);
  await main.getByRole("combobox", { name: en.Agent.filterTime }).click();
  await page.getByRole("option", { name: en.Agent.timeWeek }).click();
  await expect
    .poll(() =>
      sessionRequests.some(
        (url) =>
          url.searchParams.get("agentIDs") === researcher.id &&
          url.searchParams.get("time") === "week",
      ),
    )
    .toBe(true);

  await page.getByRole("tab", { name: en.Agent.libraryArtifacts }).click();
  await expect
    .poll(() =>
      artifactRequests.some((url) => url.searchParams.get("time") === "week"),
    )
    .toBe(true);
  await page.getByRole("tab", { name: en.Agent.libraryChats }).click();
  await expect(main.getByText(researchChat.title)).toBeVisible();
  await main.getByRole("link", { name: researchChat.title }).click();
  await expect(page).toHaveURL(new RegExp(`chat=${researchChat.id}`));
});
