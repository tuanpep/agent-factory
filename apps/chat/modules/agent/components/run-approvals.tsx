"use client";

import { Group, Stack, Text } from "@mantine/core";
import { RunApproval } from "@xone/ui/components/run-approval";
import { DecisionMark, useDecisionLabel } from "@xone/ui/components/run-call";
import { RunQuestion } from "@xone/ui/components/run-question";
import { useTranslations } from "next-intl";

import { client } from "@/modules/auth/client";
import type { OnAnswer, OnReply } from "../lib/reply";
import type { RunView } from "../lib/run-state";
import classes from "./agent.module.css";
import { ConnectPrompt } from "./connect-prompt";

/** The calls waiting for the user. */
export function RunApprovals({
  run,
  onReply,
  onAnswer,
}: {
  run: RunView;
  onReply: OnReply;
  onAnswer: OnAnswer;
}) {
  if (run.status !== "running") return null;
  return run.trace.flatMap((item) => {
    if (item.kind !== "tool") return [];
    const key = `${item.step}:${item.callID}`;
    return [
      ...(item.permission?.state === "pending"
        ? [
            <RunApproval
              key={item.permission.request.id}
              tool={item.tool}
              agentName={run.agent}
              resources={item.permission.request.resources}
              arguments={item.permission.request.arguments}
              edited={(item.permission.request.attempt ?? 1) > 1}
              simple
              fromApp={item.permission.request.origin === "app"}
              onReply={replyTo(item.permission.request.id, onReply)}
              load={loadOf(item.permission.request.id)}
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
      ...(item.input?.state === "pending"
        ? [
            <RunQuestion
              key={`${item.step}:${item.callID}:input`}
              agentName={run.agent}
              question={item.input.request.question}
              choices={item.input.request.choices}
              onAnswer={answerTo(run.runID, item.input.request.id, onAnswer)}
              load={loadOf(item.input.request.id)}
            />,
          ]
        : []),
    ];
  });
}

function loadOf(requestID: string) {
  return () => client.wait.settled(requestID);
}

function replyTo(requestID: string, onReply: OnReply) {
  return (...[value, message, remember, edit]: ReplyArguments) =>
    onReply(requestID, value, message, remember, edit);
}

function answerTo(runID: string, requestID: string, onAnswer: OnAnswer) {
  return (answer: string) => onAnswer(runID, requestID, answer);
}

type ReplyArguments =
  Parameters<OnReply> extends [string, ...infer Rest] ? Rest : never;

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
