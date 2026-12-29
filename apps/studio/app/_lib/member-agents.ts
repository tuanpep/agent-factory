import { client } from "./client";

/** What a member of an isolated workspace sees: runnable agents plus their own that cannot run now. */
export const memberAgents = () => client.agent.list({ maintained: "true" });
