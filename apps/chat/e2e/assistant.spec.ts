import { expect, test, type Page } from "@playwright/test";

import { sessionPage } from "./api";
import { en, vi } from "./messages";

const time = "2026-01-01T00:00:00.000Z";
const agent = (id: string, name: string) => ({
  id,
  name,
  description: "",
  mode: "primary",
  model: "test",
  tools: [],
});
// The company assistant is listed second, so a chat that opens on it did not just take the first agent.
const researcher = agent("agent_1", "Researcher");
const assistant = agent("agent_2", "Assistant");

async function fixture(
  page: Page,
  { agents = [researcher, assistant], paused = false } = {},
) {
  const sessions: unknown[] = [];
  await page.route("**/api/**", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const post = request.method() === "POST";
    if (path === "/api/agents") return route.fulfill({ json: agents });
    if (path === "/api/settings")
      return route.fulfill({
        json: { defaultAgent: assistant.name, revision: 0 },
      });
    if (path === "/api/sessions" && post) {
      sessions.push(request.postDataJSON());
      return route.fulfill({
        json: {
          id: "session_1",
          agentID: assistant.id,
          agent: assistant.name,
          title: "Hello",
          createdAt: time,
          updatedAt: time,
          lastRunID: null,
        },
      });
    }
    if (path === "/api/sessions")
      return route.fulfill({ json: sessionPage([]) });
    // What the server answers for a run of a paused agent.
    if (path === "/api/runs" && post && paused)
      return route.fulfill({
        status: 403,
        json: {
          error: { code: "forbidden", message: "This agent is unavailable." },
        },
      });
    return route.fulfill({ status: 404 });
  });
  return { sessions };
}

for (const [locale, copy] of [
  ["en", en],
  ["vi", vi],
] as const) {
  test.describe(`company assistant (${locale})`, () => {
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([
        { name: "DX_LOCALE", value: locale, url: baseURL },
      ]);
    });

    const send = async (page: Page) => {
      const composer = page.getByRole("textbox", { name: copy.Agent.task });
      await composer.fill("Hello");
      await composer.press("Enter");
    };

    test("takes a first message with no agent chosen", async ({ page }) => {
      const sent = await fixture(page);
      await page.goto("/");
      await expect(
        page.getByText(
          copy.Agent.assistantIntro.replace("{name}", assistant.name),
        ),
      ).toBeVisible();
      await send(page);
      await expect
        .poll(() => sent.sessions)
        .toMatchObject([{ agentID: assistant.id }]);
    });

    test("says what to do when the assistant is removed", async ({ page }) => {
      await fixture(page, { agents: [researcher] });
      await page.goto("/");
      await expect(page.getByText(copy.Agent.assistantMissing)).toBeVisible();
      await expect(
        page.getByRole("textbox", { name: copy.Agent.task }),
      ).toBeEnabled();
    });

    test("says what to do when the assistant is paused", async ({ page }) => {
      await fixture(page, { paused: true });
      await page.goto("/");
      await send(page);
      await expect(page.getByText(copy.Agent.assistantPaused)).toBeVisible();
    });
  });
}
