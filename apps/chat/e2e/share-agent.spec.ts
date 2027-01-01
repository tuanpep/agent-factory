import {
  expect,
  request,
  test,
  type APIRequestContext,
} from "@playwright/test";

import { en } from "./messages";
import { admin } from "./seed";

const server = `http://127.0.0.1:${process.env.CHAT_FIXTURE_PORT ?? 3148}`;

/** Sam may share agents; the admin decides, through the server API Studio uses, which Chat does not forward. */
const sam = { email: "sam@example.com", password: admin.password };

test.use({ storageState: { cookies: [], origins: [] } });

async function signedIn(
  api: APIRequestContext,
  account: { email: string; password: string },
  origin: string,
) {
  const response = await api.post("/api/auth/login", {
    data: account,
    headers: { origin },
  });
  expect(response.ok()).toBe(true);
}

test("a person shares their agent, answers a requested change and sees it approved", async ({
  page,
  baseURL,
}) => {
  const origin = new URL(baseURL!).origin;
  await signedIn(page.request, sam, origin);
  await page
    .context()
    .addCookies([{ name: "DX_LOCALE", value: "en", url: baseURL! }]);
  const post = async (
    api: APIRequestContext,
    url: string,
    data: unknown,
    from = origin,
  ) => {
    const response = await api.post(url, { data, headers: { origin: from } });
    expect(response.ok(), await response.text()).toBe(true);
    return response.json();
  };
  const name = `Returns desk ${Date.now()}`;
  const agent = await post(page.request, "/api/personal-agents", {
    name,
    description: "Answers questions about returns",
    prompt: "Help customers with returns.",
    tools: [],
    knowledgeBases: [],
  });
  const session = await post(page.request, "/api/sessions", {
    agentID: agent.id,
    title: "Refund window",
  });
  await post(page.request, "/api/runs", {
    agentID: agent.id,
    sessionID: session.id,
    task: "How long do I have? Write to zelda@marker.test.",
  });

  await page.goto(`/agents/${agent.id}`);
  await page.getByRole("link", { name: en.Share.action }).click();
  const example = page.getByRole("checkbox", { name: "Refund window" });
  await expect(example).not.toBeChecked();
  await example.check();
  await page.getByRole("button", { name: en.Share.review }).click();
  const shared = page.getByTestId("shared");
  await expect(shared).toContainText("Help customers with returns.");
  await expect(shared).not.toContainText("zelda@marker.test");
  await expect(page.getByTestId("private")).toContainText(
    en.Share.dropped.conversations,
  );
  await page.getByRole("button", { name: en.Share.send }).click();
  await page.waitForURL(new RegExp(`/agents/${agent.id}$`));
  await expect(page.getByText(en.Share.states.pending)).toBeVisible();

  const reviewer = await request.newContext({ baseURL: server });
  await signedIn(reviewer, admin, server);
  const mine = async () => {
    const list = await (await reviewer.get("/api/promotions")).json();
    return list.find(
      (entry: { agentID: string }) => entry.agentID === agent.id,
    );
  };
  const first = await mine();
  // The reviewer receives the text the creator confirmed.
  expect(first.candidate.cases[0].task).toBe(
    "How long do I have? Write to removed.",
  );
  await post(
    reviewer,
    `/api/promotions/${first.id}/decision`,
    {
      decision: "changes",
      expectedRevision: first.revision,
      note: "Say who it is for.",
    },
    server,
  );

  await page.goto("/inbox");
  await expect(page.getByText("Say who it is for.")).toBeVisible();
  await page.goto(`/agents/${agent.id}`);
  await expect(page.getByText("Reviewer: Say who it is for.")).toBeVisible();
  await page.getByRole("link", { name: en.Share.answer }).click();
  await page
    .getByLabel(en.Share.purpose)
    .fill("Answer returns questions for the support team.");
  await page.getByRole("checkbox", { name: "Refund window" }).check();
  await page.getByRole("button", { name: en.Share.review }).click();
  await page.getByRole("button", { name: en.Share.send }).click();
  await page.waitForURL(new RegExp(`/agents/${agent.id}$`));
  await expect(page.getByText(en.Share.states.pending)).toBeVisible();

  const again = await mine();
  expect(again.id).toBe(first.id);
  const tested = await post(
    reviewer,
    `/api/promotions/${again.id}/test`,
    {
      model: "scripted",
    },
    server,
  );
  await post(
    reviewer,
    `/api/promotions/${again.id}/decision`,
    {
      decision: "approve",
      expectedRevision: tested.revision,
    },
    server,
  );
  await reviewer.dispose();

  await page.goto(`/agents/${agent.id}`);
  await expect(page.getByText(en.Share.states.approved)).toBeVisible();
  // Her earlier chat is still hers.
  expect((await page.request.get(`/api/sessions/${session.id}`)).ok()).toBe(
    true,
  );
});
