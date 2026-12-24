import { McpEndpoint } from "@xone/contracts/mcp-endpoint";
import { expect, it } from "vitest";

import {
  MCP_KEY_PLACEHOLDER,
  mcpClientConfig,
  mcpEndpointUrl,
  mcpKeyLink,
  mcpToolPreview,
} from "./mcp";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";

it("builds the absolute MCP endpoint URL from the Studio origin", () => {
  expect(mcpEndpointUrl("https://studio.example.test")).toBe(
    "https://studio.example.test/api/mcp",
  );
});

it("builds a pasteable MCP client config with an agent key placeholder", () => {
  const config = JSON.parse(
    mcpClientConfig("orders-agent", "https://studio.example.test/api/mcp"),
  );
  expect(config).toEqual({
    mcpServers: {
      "orders-agent": {
        type: "http",
        url: "https://studio.example.test/api/mcp",
        headers: { Authorization: `Bearer ${MCP_KEY_PLACEHOLDER}` },
      },
    },
  });
});

it("links to the agent keys section on the triggers tab", () => {
  expect(mcpKeyLink(AGENT_ID)).toBe(
    `/agents/${AGENT_ID}?tab=triggers#api-keys`,
  );
});

it("previews the tool with the shared contracts mapping", () => {
  const spec = { name: "orders-agent", description: "Orders helper" };
  expect(JSON.parse(mcpToolPreview(spec))).toEqual(McpEndpoint.tool(spec));
});
