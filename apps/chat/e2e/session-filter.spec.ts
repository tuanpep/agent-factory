import { expect, test } from "@playwright/test";

import { sessionPage } from "./api";
import { en } from "./messages";

const now = Date.now();
const day = 24 * 60 * 60 * 1000;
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

function session(
  id: string,
  title: string,
  updatedAt: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    agentID: agent.id,
    agent: agent.name,
    title,
    pinned: false,
    archived: false,
    createdAt: updatedAt,
    updatedAt,
    lastRunID: null,
    ...overrides,
  };
}

const today = session(
  "session_1",
  "Fix login bug",
  new Date(now).toISOString(),
);
const week = session(
  "session_2",
  "Research notes",
  new Date(now - 3 * day).toISOString(),
  { agentID: researcher.id, agent: researcher.name },
);
const month = session(
  "session_3",
  "Monthly report",
  new Date(now - 10 * day).toISOString(),
);
const old = session(
  "session_4",
  "Old research",
  new Date(now - 45 * day).toISOString(),
  { agentID: researcher.id, agent: researcher.name },
);
const sessions = [today, week, month, old];

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

test("sidebar session filter combines text, agents and time in a popover", async ({
  page,
}) => {
  const requests: URL[] = [];
  await page.route("**/api/**", (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === "/api/agents")
      return route.fulfill({ json: [agent, researcher] });
    if (path === "/api/sessions") {
      requests.push(url);
      const term = (url.searchParams.get("q") ?? "").toLowerCase();
      const agentIDs = (url.searchParams.get("agentIDs") ?? "")
        .split(",")
        .filter(Boolean);
      const time = url.searchParams.get("time") ?? "any";
      const archived = url.searchParams.get("archived") === "true";
      const limit = Number(url.searchParams.get("limit") ?? "25");
      const offset = Number(url.searchParams.get("offset") ?? "0");
      const current = Date.now();
      const days = time === "week" ? 7 : time === "month" ? 30 : 0;
      const since =
        time === "today"
          ? new Date(
              new Date(current).getFullYear(),
              new Date(current).getMonth(),
              new Date(current).getDate(),
            ).getTime()
          : time === "any"
            ? null
            : current - days * day;
      const matching = sessions.filter(
        (item) =>
          item.archived === archived &&
          (!agentIDs.length || agentIDs.includes(item.agentID)) &&
          (!term ||
            item.title.toLowerCase().includes(term) ||
            item.agent.toLowerCase().includes(term)) &&
          (since === null || Date.parse(item.updatedAt) >= since),
      );
      return route.fulfill({
        json: sessionPage(matching.slice(offset, offset + limit), {
          active: 4,
          archived: 0,
        }),
      });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/");
  const history = page.getByRole("navigation", {
    name: en.Agent.historyLabel,
  });
  const link = (title: string) => history.getByRole("link", { name: title });
  for (const item of sessions) await expect(link(item.title)).toBeVisible();

  await history
    .getByRole("button", { name: en.Agent.filterConversations })
    .click();
  const dialog = page.getByRole("dialog", {
    name: en.Agent.filterConversations,
  });
  await expect(dialog).toBeVisible();

  const search = dialog.getByRole("searchbox", { name: en.Agent.filterSearch });
  await search.fill("  RESEARCH ");
  await expect
    .poll(() =>
      requests.some((url) => url.searchParams.get("q") === "RESEARCH"),
    )
    .toBe(true);
  await expect(link(week.title)).toBeVisible();
  await expect(link(old.title)).toBeVisible();
  await expect(link(today.title)).toHaveCount(0);
  await expect(link(month.title)).toHaveCount(0);
  await search.fill("");

  await dialog.getByRole("combobox", { name: en.Agent.filterByAgent }).click();
  await page.getByRole("option", { name: agent.name }).click();
  await expect(link(today.title)).toBeVisible();
  await expect(link(month.title)).toBeVisible();
  await expect(link(week.title)).toHaveCount(0);
  await expect(link(old.title)).toHaveCount(0);

  await search.click();
  await dialog.getByRole("combobox", { name: en.Agent.filterTime }).click();
  await page.getByRole("option", { name: en.Agent.timeToday }).click();
  await expect(link(today.title)).toBeVisible();
  await expect(link(month.title)).toHaveCount(0);
  await expect(link(week.title)).toHaveCount(0);
  await expect(link(old.title)).toHaveCount(0);

  await search.fill("missing");
  await expect(history.getByRole("status")).toHaveText(
    en.Agent.noMatchingConversations,
  );

  await dialog.getByRole("button", { name: en.Agent.clearFilters }).click();
  await search.clear();
  for (const item of sessions) await expect(link(item.title)).toBeVisible();
  await expect(history.getByRole("status")).toHaveCount(0);
});
