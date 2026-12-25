import { expect, test } from "@playwright/test";

import { sessionPage } from "./api";
import { vi } from "./messages";

const time = "2026-01-01T00:00:00.000Z";
const agent = {
  id: "agent_1",
  name: "Assistant",
  description: "",
  mode: "primary",
  model: "test",
  tools: [],
};
const session = {
  id: "session_1",
  agentID: agent.id,
  agent: agent.name,
  title: "Test conversation",
  pinned: false,
  archived: false,
  createdAt: time,
  updatedAt: time,
  lastRunID: null,
};

test("session actions stay on the conversation and use dialogs, not browser prompts", async ({
  page,
}) => {
  const patches: unknown[] = [];
  let deleted = false;
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/agents") return route.fulfill({ json: [agent] });
    if (path === "/api/sessions")
      return route.fulfill({ json: sessionPage([session]) });
    if (path === `/api/sessions/${session.id}`) {
      if (request.method() === "PATCH") {
        const body = request.postDataJSON() as Record<string, unknown>;
        patches.push(body);
        return route.fulfill({ json: { ...session, ...body } });
      }
      if (request.method() === "DELETE") {
        deleted = true;
        return route.fulfill({ json: {} });
      }
      return route.fulfill({ json: { session, runs: [] } });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto(`/?chat=${session.id}`);
  const history = page.getByRole("navigation", {
    name: vi.Agent.historyLabel,
  });
  const actions = history.getByRole("button", {
    name: vi.Agent.sessionActions,
  });

  // With a mouse, a row shows its menu only under the pointer.
  const row = history.getByRole("link", { name: session.title });
  const openActions = async () => {
    await row.hover();
    await actions.click();
  };

  await openActions();
  await expect(page).toHaveURL(/chat=session_1/);

  await page.getByRole("menuitem", { name: vi.Agent.renameSession }).click();
  const rename = page.getByRole("dialog", { name: vi.Agent.renameSession });
  await expect(rename).toBeVisible();
  await rename
    .getByRole("textbox", { name: vi.Agent.sessionTitle })
    .fill("Renamed conversation");
  await rename.getByRole("button", { name: vi.Agent.save }).click();
  await expect(rename).toBeHidden();
  expect(patches).toContainEqual({ title: "Renamed conversation" });

  await openActions();
  await page.getByRole("menuitem", { name: vi.Agent.pinSession }).click();
  await expect
    .poll(() =>
      patches.some((patch) => (patch as { pinned?: boolean }).pinned === true),
    )
    .toBe(true);

  await openActions();
  await page.getByRole("menuitem", { name: vi.Agent.deleteSession }).click();
  const remove = page.getByRole("dialog", { name: vi.Agent.deleteSession });
  await expect(remove).toContainText(vi.Agent.deleteSessionConfirm);
  await remove.getByRole("button", { name: vi.Agent.deleteSession }).click();
  await expect.poll(() => deleted).toBe(true);
  await expect(page).not.toHaveURL(/chat=session_1/);
});
