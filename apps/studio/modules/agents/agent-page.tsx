"use client";

import { useCallback } from "react";

import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";
import { AgentEditor } from "./agent-editor";

/** Loads what the form chooses from, and the agent unless `id` is `new`. */
export function AgentPage({ id }: { id: string }) {
  const { data, error, reload } = useLoad(
    useCallback(async () => {
      const [detail, packs, items, agents, toolboxes] = await Promise.all([
        id === "new" ? undefined : client.agent.get(id),
        client.catalog.packs(),
        client.registry.list(),
        client.agent.specs(),
        client.toolbox.list(),
      ]);
      return { detail, packs, items, agents, toolboxes };
    }, [id]),
  );

  return data ? (
    <AgentEditor {...data} onSaved={reload} />
  ) : (
    <LoadState error={error} />
  );
}
