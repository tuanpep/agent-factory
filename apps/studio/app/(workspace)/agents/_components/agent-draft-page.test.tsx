import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { AgentDraftPage } from "./agent-draft-page";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const PROVIDER_ID = "prv_01900000-0000-7000-8000-000000000001";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000001";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("@/app/_components/auth/admin-only", () => ({
  AuthorOnly: ({ children }: { children: React.ReactNode }) => children,
}));

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(() => clearClientCache());
afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("creates an unpublished draft from only what the author keeps", async () => {
  const sent: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (init?.body)
        sent.push({ url, body: JSON.parse(String(init.body)) as unknown });
      if (url.includes("/providers"))
        return json([
          {
            id: PROVIDER_ID,
            name: "Main",
            baseUrl: "https://model.example.test",
            models: ["m"],
            revision: 1,
            createdAt: "2026-01-15T10:00:00.000Z",
            updatedAt: "2026-01-15T10:00:00.000Z",
          },
        ]);
      if (url.endsWith("/agents/suggest"))
        return json({
          name: "Returns helper",
          description: "Answers return questions",
          prompt: "Help with returns.",
          tools: [
            {
              toolbox: TOOLBOX_ID,
              name: "orders",
              version: "1.0.0",
              operations: [
                {
                  operation: "refund",
                  tool: "orders_refund",
                  description: "Refunds an order",
                  risk: "write",
                },
              ],
            },
          ],
          knowledgeBases: [],
          cases: [
            {
              name: "Refund",
              task: "Refund order 42",
              assertions: [
                { type: "finished_ok" },
                { type: "tool_called", tool: "orders_refund" },
              ],
            },
          ],
        });
      if (url.endsWith("/agents/drafts"))
        return json({ id: AGENT_ID, name: "Returns helper" }, 201);
      return json(
        { error: { code: "bad_request", message: "Case refused" } },
        400,
      );
    }),
  );
  render(<AgentDraftPage />);

  fireEvent.change(await screen.findByLabelText("What should the agent do?"), {
    target: { value: "Help with returns" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Suggest a draft" }));
  fireEvent.click(await screen.findByLabelText("orders: refund"));
  fireEvent.click(screen.getByRole("button", { name: "Create draft agent" }));

  expect(await screen.findByText("Case refused")).toBeTruthy();
  await waitFor(() => expect(sent).toHaveLength(3));
  expect(sent[1]?.body).toMatchObject({
    name: "Returns helper",
    provider: PROVIDER_ID,
    tools: [],
  });
  expect(sent[2]?.body).toMatchObject({
    assertions: [{ type: "finished_ok" }],
  });
  expect(sent.some(({ url }) => url.includes("/versions"))).toBe(false);
  expect(screen.getByRole("link", { name: "Open the draft" })).toBeTruthy();
  expect(push).not.toHaveBeenCalled();
});
