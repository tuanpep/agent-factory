import { AgentSpec } from "@xone/contracts/agent-spec";
import { McpEndpoint } from "@xone/contracts/mcp-endpoint";
import { Settings } from "@xone/contracts/settings";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { client } from "@/app/_lib/client";
import { resourceCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { McpPanel } from "./mcp-panel";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const STAMP = "2026-01-15T10:30:00.000Z";
const PUBLIC = "https://studio.example.com/api/mcp";

const spec = AgentSpec.Info.parse({
  id: AGENT_ID,
  name: "orders-agent",
  description: "Orders helper",
  category: "travel",
  createdAt: STAMP,
  updatedAt: STAMP,
});

const local = () => `${window.location.origin}/api/mcp`;

/** A server with these `mcpServer` settings that announces `resource`, or answers 404 to the metadata. */
function server(mcpServer: object, resource?: string) {
  vi.spyOn(client.settings, "get").mockResolvedValue({
    ...Settings.Info.parse({ mcpServer }),
    revision: 1,
  });
  vi.spyOn(client.oauthMetadata, "resource").mockImplementation(async () => {
    if (!resource) throw Object.assign(new Error("Not found"), { status: 404 });
    return {
      resource,
      authorization_servers: [new URL(resource).origin],
      scopes_supported: ["mcp"],
      bearer_methods_supported: ["header"],
      resource_name: "Yellow Duck",
    };
  });
}

const keyConfig = (url: string) => ({
  mcpServers: {
    "orders-agent": {
      type: "http",
      url,
      headers: { Authorization: "Bearer <agent key>" },
    },
  },
});
const shownConfig = () =>
  JSON.parse(screen.getByTestId("mcp-config").textContent ?? "");

beforeEach(() => resourceCache.clear());
afterEach(() => vi.restoreAllMocks());

it("offers the public server address first and keeps the agent key for scripts", async () => {
  server({ signIn: { enabled: true } }, PUBLIC);
  render(<McpPanel agentID={AGENT_ID} spec={spec} admin />);

  const signIn = await screen.findByText("Sign in (for people)");
  expect(
    signIn.compareDocumentPosition(
      screen.getByText("Access token, for scripts and unattended use"),
    ) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(screen.getByTestId("mcp-endpoint")).toHaveTextContent(PUBLIC);
  expect(screen.getByText(/only apps an administrator added/)).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Remove an app's access" }),
  ).toHaveAttribute("href", "/security");
  expect(shownConfig()).toEqual(keyConfig(PUBLIC));
  expect(
    screen.getByRole("link", { name: "Create an agent key" }),
  ).toHaveAttribute("href", `/agents/${AGENT_ID}?tab=triggers#api-keys`);
  expect(JSON.parse(screen.getByTestId("mcp-tool").textContent ?? "")).toEqual(
    McpEndpoint.tool(spec),
  );
});

it("names the listed client hosts", async () => {
  server(
    { signIn: { enabled: true, allowedHosts: ["app.example.com"] } },
    PUBLIC,
  );
  render(<McpPanel agentID={AGENT_ID} spec={spec} admin />);

  expect(await screen.findByText(/apps from app\.example\.com/)).toBeVisible();
});

it.each([
  [{ signIn: { enabled: true } }, "App sign-in is missing the public address"],
  [{}, "App sign-in is off"],
  [{ enabled: false }, "The MCP endpoint is off"],
])(
  "says what is missing for %j and keeps the key setup",
  async (mcp, title) => {
    server(mcp);
    render(<McpPanel agentID={AGENT_ID} spec={spec} admin={false} />);

    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByText("Sign in (for people)")).not.toBeInTheDocument();
    expect(screen.getByTestId("mcp-endpoint")).toHaveTextContent(local());
    expect(shownConfig()).toEqual(keyConfig(local()));
    expect(
      screen.queryByRole("link", { name: "Create an agent key" }),
    ).not.toBeInTheDocument();
  },
);
