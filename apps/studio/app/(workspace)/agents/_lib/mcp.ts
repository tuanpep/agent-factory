import { Api } from "@xone/contracts/api";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { McpEndpoint } from "@xone/contracts/mcp-endpoint";

/** Placeholder pasted into the client config; the real value is an agent key. */
export const MCP_KEY_PLACEHOLDER = "<agent key>";

/** Absolute URL of the streamable HTTP MCP endpoint on the site serving Studio. */
export function mcpEndpointUrl(origin: string): string {
  return `${origin}${Api.routes.mcp.post.path}`;
}

/** MCP client configuration to paste, with a placeholder for the agent key. */
export function mcpClientConfig(agentName: string, url: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [agentName]: {
          type: "http",
          url,
          headers: { Authorization: `Bearer ${MCP_KEY_PLACEHOLDER}` },
        },
      },
    },
    null,
    2,
  );
}

/** The tool definition MCP clients see in `tools/list` for this agent. */
export function mcpToolPreview(
  spec: Pick<AgentSpec.Info, "name" | "description">,
): string {
  return JSON.stringify(McpEndpoint.tool(spec), null, 2);
}

/** Link to the agent keys section on the agent's Triggers tab. */
export function mcpKeyLink(agentID: string): string {
  return `/agents/${encodeURIComponent(agentID)}?tab=triggers#api-keys`;
}
