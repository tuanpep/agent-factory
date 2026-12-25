"use client";

import { useMemo } from "react";

import { ChangeRequests } from "@/app/_components/release/changes";
import {
  maintainedChanges,
  type MaintainedChangesApi,
} from "@/app/_components/release/maintained-changes";
import { client } from "@/app/_lib/client";

type Options = Parameters<typeof maintainedChanges>[0];

/** Change requests against a saved agent. */
export function AgentChanges({
  agentID,
  user,
  maintainers,
  baseVersion,
}: {
  agentID: string;
  user: Options["user"];
  maintainers: Options["maintainers"];
  baseVersion: number;
}) {
  const api = useMemo<MaintainedChangesApi>(
    () => ({
      list: () => client.agent.changes(agentID),
      open: (input) => client.agent.openChange(agentID, input),
      update: (changeID, input) =>
        client.agent.updateChange(agentID, changeID, input as never),
      submit: (changeID, input) =>
        client.agent.submitChange(agentID, changeID, input),
      approve: (changeID, input) =>
        client.agent.approveChange(agentID, changeID, input),
      reject: (changeID, input) =>
        client.agent.rejectChange(agentID, changeID, input),
      rebase: (changeID, input) =>
        client.agent.rebaseChange(agentID, changeID, input),
    }),
    [agentID],
  );
  return (
    <ChangeRequests
      adapter={maintainedChanges({
        cacheKey: `agent:${agentID}:changes`,
        api,
        user,
        maintainers,
        baseVersion,
      })}
    />
  );
}
