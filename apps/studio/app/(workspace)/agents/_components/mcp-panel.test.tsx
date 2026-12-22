import { AgentSpec } from "@xone/contracts/agent-spec";
import { McpEndpoint } from "@xone/contracts/mcp-endpoint";
import { screen } from "@testing-library/react";
import { expect, it } from "vitest";

import { render } from "@/test/render";
import { McpPanel } from "./mcp-panel";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const STAMP = "2026-01-15T10:30:00.000Z";

const spec = AgentSpec.Info.parse({
  id: AGENT_ID,
  name: "orders-agent",
  description: "Orders helper",
  category: "travel",
  createdAt: STAMP,
  updatedAt: STAMP,
});

it("shows the endpoint, client config, key link and tool preview", async () => {
  render(<McpPanel agentID={AGENT_ID} spec={spec} />);
  const url = `${window.location.origin}/api/mcp`;

  expect(await screen.findByText("Use from MCP clients")).toBeInTheDocument();
  expect(screen.getByTestId("mcp-endpoint")).toHaveTextContent(url);
  expect(
    JSON.parse(screen.getByTestId("mcp-config").textContent ?? ""),
  ).toEqual({
    mcpServers: {
      "orders-agent": {
        type: "http",
        url,
        headers: { Authorization: "Bearer <agent key>" },
      },
    },
  });
  expect(
    screen.getByRole("link", { name: "Create an agent key" }),
  ).toHaveAttribute("href", `/agents/${AGENT_ID}?tab=triggers#api-keys`);
  expect(JSON.parse(screen.getByTestId("mcp-tool").textContent ?? "")).toEqual(
    McpEndpoint.tool(spec),
  );
});
