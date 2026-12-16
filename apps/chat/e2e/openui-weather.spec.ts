import { expect, test } from "@playwright/test";
import type { Event } from "@xone/contracts/event";
import type { Run } from "@xone/contracts/run";
import { Sse } from "@xone/contracts/sse";
import { Weather } from "@xone/contracts/weather";

import { sessionPage } from "./api";
import { en } from "./messages";

const time = "2026-12-15T15:15:00.000Z";
const agent = {
  id: "agt_1",
  name: "Weather",
  description: "",
  mode: "primary",
  model: "test",
  tools: [],
};
const running: Run.Info = {
  id: "run_weather",
  task: "Weather in Springfield, Illinois?",
  agentID: agent.id,
  agent: agent.name,
  model: agent.model,
  parentRunID: null,
  sessionID: "session_weather",
  status: "running",
  createdAt: time,
  finishedAt: null,
  answer: null,
  steps: 0,
  toolCalls: 0,
  toolErrors: 0,
  usage: { input: 1, output: 1, total: 2 },
};
const session = {
  id: running.sessionID,
  agentID: agent.id,
  agent: agent.name,
  title: "Weather",
  createdAt: time,
  updatedAt: time,
  lastRunID: running.id,
};
const forecast: Weather.Forecast = {
  location: "Springfield, Illinois, United States",
  timezone: "America/Chicago",
  current: { time: "2026-12-15T09:15", temperature: -3.5, wind: 0 },
  days: [
    { date: "2026-12-15", high: 0, low: -5 },
    { date: "2026-12-16", high: 2, low: -1, probability: 0 },
    { date: "2026-12-17", high: 7, low: 1, probability: 30 },
  ],
};
const presentation = Weather.presentation(forecast);
const finished: Event.Of<"run.finished"> = {
  type: "run.finished",
  runID: running.id,
  time,
  seq: 1,
  status: "completed",
  answer: "**Forecast text for copy.**",
  presentation,
  steps: 2,
  toolCalls: 1,
  toolErrors: 0,
  usage: running.usage,
};
const rich: Run.Info = { ...running, ...finished, finishedAt: time };
const variants: Run.Info[] = [
  {
    ...rich,
    id: "run_malformed",
    answer: "**Malformed document fallback.**",
    presentation: {
      ...presentation,
      document: presentation.document.slice(0, -1),
    },
  },
  {
    ...rich,
    id: "run_unsupported",
    answer: "**Unsupported version fallback.**",
    presentation: { ...presentation, version: 2 },
  },
  {
    ...rich,
    id: "run_interactive",
    answer: "**Unexpected statement fallback.**",
    presentation: {
      ...presentation,
      document: `${presentation.document}\nextra = "Not part of the weather card"`,
    },
  },
  {
    ...rich,
    id: "run_legacy",
    answer: "**Legacy text.**",
    presentation: undefined,
  },
  {
    ...rich,
    id: "run_no_measurements",
    answer: "**No measurements fallback.**",
    presentation: Weather.presentation({
      ...forecast,
      current: { time: forecast.current.time },
      days: [
        { date: "2026-12-15" },
        { date: "2026-12-16" },
        { date: "2026-12-17" },
      ],
    }),
  },
  {
    ...rich,
    id: "run_misaligned",
    answer: "**Misaligned dates fallback.**",
    presentation: Weather.presentation({
      ...forecast,
      days: [forecast.days[1], forecast.days[0], forecast.days[2]],
    }),
  },
];

test("Weather is the primary run answer, including after reload, with Markdown fallback and copy", async ({
  page,
  context,
  baseURL,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
  await page.setViewportSize({ width: 320, height: 740 });
  const outside: string[] = [];
  let restored = false;
  let terminalSent = false;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== baseURL) {
      outside.push(url.href);
      return route.abort();
    }
    switch (url.pathname) {
      case "/api/agents":
        return route.fulfill({ json: [agent] });
      case "/api/sessions":
        return route.fulfill({ json: sessionPage([session]) });
      case `/api/sessions/${session.id}`:
        return route.fulfill({
          json: { session, runs: [...variants, restored ? rich : running] },
        });
      case `/api/runs/${running.id}/events`:
        if (!restored) terminalSent = true;
        return route.fulfill({
          contentType: "text/event-stream",
          body: restored ? "" : Sse.encode("event", finished, finished.seq),
        });
      default:
        if (url.pathname.endsWith("/events"))
          return route.fulfill({ contentType: "text/event-stream", body: "" });
        if (url.pathname === "/api/runs" || url.pathname.endsWith("/artifacts"))
          return route.fulfill({ json: [] });
        return route.continue();
    }
  });

  await page.goto(`/?chat=${session.id}`);
  const turn = page.locator(`#run-${running.id}`);
  const card = turn.getByRole("region", {
    name: "Weather for Springfield, Illinois, United States",
  });
  await expect(card.getByText("Current: -3.5 °C")).toBeVisible();
  expect(terminalSent).toBe(true);
  await expect(card.getByText("Feels like: —")).toBeVisible();
  await expect(card.getByText("Wind: 0 km/h")).toBeVisible();
  await expect(card.getByText(/09:15.*America\/Chicago/)).toBeVisible();
  await expect(card.getByText("Source: Open-Meteo")).toBeVisible();
  const table = card.getByRole("table", { name: "Three-day forecast" });
  await expect(table.getByRole("rowheader")).toHaveText([
    "Dec 15",
    "Dec 16",
    "Dec 17",
  ]);
  await expect(table.getByRole("row").nth(2).getByRole("cell")).toHaveText([
    "2 °C",
    "-1 °C",
    "0 %",
  ]);
  await expect(turn.getByText("Forecast text for copy.")).toHaveCount(0);
  await turn.getByRole("button", { name: en.Agent.copyAnswer }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    finished.answer,
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(
    320,
  );

  for (const variant of variants) {
    const answer = page.locator(`#run-${variant.id}`);
    await expect(answer.locator("strong")).toHaveText(
      variant.answer?.replaceAll("**", "") ?? "",
    );
    await expect(answer.getByRole("table")).toHaveCount(0);
  }
  restored = true;
  await page.reload();
  await expect(card).toBeVisible();
  await expect(turn.getByText("Forecast text for copy.")).toHaveCount(0);
  await expect(page.locator("#run-run_misaligned strong")).toHaveText(
    "Misaligned dates fallback.",
  );
  await expect(page.locator("#run-run_no_measurements strong")).toHaveText(
    "No measurements fallback.",
  );
  expect(outside).toEqual([]);
});
