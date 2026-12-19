"use client";

import { Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";

import type { OnReply } from "../lib/reply";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { ApprovalPrompt } from "./approval-prompt";
import { ConnectPrompt } from "./connect-prompt";
import { DecisionMark, useDecisionLabel } from "./tool-marks";

/** The calls waiting for the user. */
export function RunApprovals({
  run,
  onReply,
}: {
  run: RunView;
  onReply: OnReply;
}) {
  if (run.status !== "running") return null;
  return run.trace.flatMap((item) => {
    if (item.kind !== "tool") return [];
    const key = `${item.step}:${item.callID}`;
    return [
      ...(item.permission?.state === "pending"
        ? [
            <ApprovalPrompt
              key={`permission:${key}`}
              tool={item.tool}
              agentName={run.agent}
              request={item.permission.request}
              arguments={item.arguments}
              onReply={onReply}
            />,
          ]
        : []),
      ...(item.connection?.state === "pending"
        ? [
            <ConnectPrompt
              key={`connection:${key}`}
              request={item.connection.request}
            />,
          ]
        : []),
    ];
  });
}

/** A delegated run's steps are not in the conversation, so its past decisions are listed here. */
export function DelegatedDecisions({ run }: { run: RunView }) {
  const t = useTranslations("Agent");
  const decisionLabel = useDecisionLabel();
  const decisions = run.trace.flatMap((item) =>
    item.kind === "tool" &&
    item.permission &&
    item.permission.state !== "pending"
      ? [{ item, permission: item.permission }]
      : [],
  );
  if (decisions.length === 0) return null;
  return (
    <Stack gap={4}>
      {decisions.map(({ item, permission }) => (
        <Group
          key={`${item.step}:${item.callID}`}
          gap="xs"
          wrap="nowrap"
          align="start"
        >
          <DecisionMark permission={permission} />
          <Text size="xs" c="dimmed" className={classes.text}>
            {t("approvalRecorded", {
              agent: run.agent,
              tool: item.tool,
              decision: decisionLabel(permission),
            })}
            {permission.state === "reject" &&
              permission.message &&
              ` · ${permission.message}`}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}
