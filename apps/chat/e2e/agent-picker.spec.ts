import { expect, test } from "@playwright/test";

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
const researcher = {
  ...agent,
  id: "agent_2",
  name: "Researcher",
  description: "Compares sources and summarizes findings.",
  mode: "all",
};
const writer = {
  ...agent,
  id: "agent_3",
  name: "Writer",
  description: "Writes drafts.",
  mode: "all",
};
const support = {
  ...agent,
  id: "agent_4",
  name: "Support",
  description:
    "Answers questions and routes long descriptions without widening the dropdown horizontally.",
  mode: "all",
};

function session(
  id: string,
  agentInfo: typeof agent,
  updatedAt: string,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    agentID: agentInfo.id,
    agent: agentInfo.name,
    title: id,
    pinned: false,
    archived: false,
    createdAt: updatedAt,
    updatedAt,
    lastRunID: null,
    ...overrides,
  };
}

const sessions = [
  session("writer_session", writer, "2026-01-04T00:00:00.000Z"),
  session("research_session", researcher, "2026-01-03T00:00:00.000Z"),
  session("archived_session", support, "2026-01-05T00:00:00.000Z", {
    archived: true,
  }),
];

test.beforeEach(async ({ context, baseURL }) => {
  await context.addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL }]);
});

test("agent picker searches and groups pinned, recent and remaining agents", async ({
  page,
}) => {
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/agents")
      return route.fulfill({ json: [agent, researcher, writer, support] });
    if (path === "/api/sessions")
      return route.fulfill({ json: sessionPage(sessions) });
    if (path === "/api/settings/preferences")
      return route.fulfill({
        json:
          request.method() === "PATCH"
            ? request.postDataJSON()
            : { pinnedAgentIDs: ["agent_3"], revision: 0 },
      });
    return route.fulfill({ json: [] });
  });
  await page.goto("/");

  const label = (name: string) => en.Agent.agentChoice.replace("{name}", name);
  await page.getByRole("button", { name: label(agent.name) }).click();
  const dialog = page.getByRole("dialog", { name: label(agent.name) });
  await expect(dialog).toBeVisible();
  const search = dialog.getByRole("searchbox", { name: en.Agent.searchAgents });
  await expect(search).toBeFocused();

  const pinned = dialog.getByRole("region", { name: en.Agent.pinnedAgents });
  await expect(pinned.getByRole("button", { name: writer.name })).toBeVisible();
  const recent = dialog.getByRole("region", { name: en.Agent.recentAgents });
  await expect(
    recent.getByRole("button", { name: researcher.name }),
  ).toBeVisible();
  await expect(recent.getByRole("button", { name: writer.name })).toHaveCount(
    0,
  );
  const all = dialog.getByRole("region", { name: en.Agent.allAgents });
  await expect(all.getByRole("button", { name: agent.name })).toBeVisible();
  await expect(all.getByRole("button", { name: support.name })).toBeVisible();
  await expect(all.getByRole("button", { name: researcher.name })).toHaveCount(
    0,
  );
  await expect(all.getByRole("button", { name: writer.name })).toHaveCount(0);
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  const viewport = dialog.locator(".mantine-ScrollArea-viewport");
  expect(
    await viewport.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);

  await search.fill("compare");
  await expect(
    dialog.getByRole("button", { name: researcher.name }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: agent.name })).toHaveCount(0);
  await search.fill("missing");
  await expect(dialog.getByRole("status")).toHaveText(en.Agent.noAgentsFound);

  await search.fill("");
  await dialog.getByRole("button", { name: researcher.name }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: label(researcher.name) }),
  ).toBeVisible();
});

test("sidebar pin action saves agent pins through the preferences API", async ({
  page,
}) => {
  const patches: unknown[] = [];
  let pinnedAgentIDs = ["agent_3"];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/agents")
      return route.fulfill({ json: [agent, researcher, writer, support] });
    if (path === "/api/sessions")
      return route.fulfill({ json: sessionPage(sessions) });
    if (path === "/api/settings/preferences") {
      if (request.method() === "PATCH") {
        const body = request.postDataJSON() as { pinnedAgentIDs: string[] };
        patches.push(body);
        pinnedAgentIDs = body.pinnedAgentIDs;
      }
      return route.fulfill({ json: { pinnedAgentIDs, revision: patches.length } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto("/");

  const history = page.getByRole("navigation", {
    name: en.Agent.historyLabel,
  });
  // Each row's menu button follows the row, so the pinned Writer comes first and Assistant second.
  await expect(history.getByRole("button", { name: writer.name })).toBeVisible();
  // With a mouse, a row shows its menu only under the pointer.
  await history.getByRole("button", { name: agent.name }).hover();
  await history
    .getByRole("button", { name: en.Agent.agentActions })
    .nth(1)
    .click();
  await page.getByRole("menuitem", { name: en.Agent.pinAgent }).click();
  await expect
    .poll(() => patches)
    .toEqual([{ pinnedAgentIDs: ["agent_1", "agent_3"], revision: 0 }]);
  await expect(history.getByRole("button", { name: agent.name })).toBeVisible();
});
