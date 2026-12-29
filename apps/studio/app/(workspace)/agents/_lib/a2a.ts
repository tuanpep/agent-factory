import { Api } from "@xone/contracts/api";
import type { AgentSpec } from "@xone/contracts/agent-spec";

/** The environment variable the example reads the agent key from, so no key is ever written into it. */
export const A2A_KEY_VARIABLE = "AGENT_KEY";

/** Absolute URL of the agent's A2A JSON-RPC endpoint on the site serving Studio. */
export function a2aEndpointUrl(origin: string, agentID: string): string {
  return `${origin}${Api.path(Api.routes.a2a.rpc.path, { agentID })}`;
}

/** Absolute URL of the Agent Card. Reading it needs the same bearer token as calling the agent. */
export function a2aCardUrl(origin: string, agentID: string): string {
  return `${origin}${Api.path(Api.routes.a2a.card.path, { agentID })}`;
}

/** Shell commands that read the card, then send one message and wait for the answer. */
export function a2aExample(origin: string, agentID: string): string {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "SendMessage",
    params: {
      message: {
        messageId: "message-1",
        role: "ROLE_USER",
        parts: [{ text: "Hello" }],
      },
    },
  });
  const authorization = `-H "Authorization: Bearer $${A2A_KEY_VARIABLE}"`;
  return [
    `export ${A2A_KEY_VARIABLE}='<agent key>'`,
    "",
    `curl ${authorization} \\`,
    `  '${a2aCardUrl(origin, agentID)}'`,
    "",
    `curl ${authorization} \\`,
    "  -H 'Content-Type: application/json' \\",
    "  -H 'A2A-Version: 1.0' \\",
    `  -d '${body}' \\`,
    `  '${a2aEndpointUrl(origin, agentID)}'`,
  ].join("\n");
}

/** What keeps another agent from calling this one. */
export type A2aBlocker =
  "disabled" | "subagent" | "description" | "inputs" | "files";

/**
 * Reads the version that is live, because that is what an A2A call runs. A message carries only text, so an agent that
 * needs input fields or files cannot be started this way. An unknown setting or version blocks nothing yet.
 */
export function a2aBlockers(
  enabled: boolean | undefined,
  live: AgentSpec.Info | undefined,
): A2aBlocker[] {
  const found: (A2aBlocker | false)[] = [
    enabled === false && "disabled",
    live?.mode === "subagent" && "subagent",
    live !== undefined && live.description.trim() === "" && "description",
    live?.io?.input?.schema !== undefined && "inputs",
    (live?.io?.input?.files?.min ?? 0) > 0 && "files",
  ];
  return found.filter((blocker): blocker is A2aBlocker => blocker !== false);
}
