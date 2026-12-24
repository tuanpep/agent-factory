"use client";

import { Stack, Text } from "@mantine/core";
import type { RunAudit } from "@xone/contracts/run-audit";
import { RunStatus } from "@xone/ui/components/run-status";
import { RunWarnings } from "@xone/ui/components/run-warnings";
import { useTranslations } from "next-intl";

import classes from "./runs-page.module.css";

/** Reasons the messages name. An attempt's reason is stored as free text. */
const MODEL_FAILURES = [
  "auth",
  "rate_limit",
  "bad_request",
  "network",
  "aborted",
  "provider",
] as const;

/** How a run ended or what it waits for, and why, as far as the audit records it. */
export function RunOutcomeSummary({ node }: { node: RunAudit.Node }) {
  const t = useTranslations("Audit.runs");
  const waiting = node.approvals.find((item) => item.status === "pending");
  const why =
    node.status === "running"
      ? waiting
        ? t(`outcome.waiting.${waiting.kind}`, { tool: waiting.tool })
        : t("outcome.running")
      : node.stopReason
        ? t(`outcome.reasons.${node.stopReason}`)
        : t(`outcome.statuses.${node.status}`);
  const failed = node.status === "failed";
  const failures = failed ? [...new Set(failuresOf(node, t))] : [];

  return (
    <Stack gap={4} role="group" aria-label={t("outcome.label")}>
      <RunStatus
        status={node.status}
        stopReason={node.stopReason}
        waiting={waiting?.kind}
      />
      {failures.map((failure) => (
        <Text key={failure} fw={600} c="red" className={classes.fact}>
          {failure}
        </Text>
      ))}
      <Text size="sm" className={classes.fact}>
        {why}
        {failed &&
          node.stopReason === "error" &&
          !node.failure &&
          failures.length === 0 &&
          ` ${t("outcome.noCause")}`}
      </Text>
      <Text size="sm" c="dimmed">
        {t("result")}:{" "}
        {node.outcome.answered ? t("answered") : t("notAnswered")}
        {node.outcome.structuredResult && ` · ${t("structured")}`}
      </Text>
      <RunWarnings warnings={node.outcome.warnings} />
    </Stack>
  );
}

/**
 * The recorded cause first, then the failures the run met on its way. Without a recorded cause none is named as one: a
 * run can get past a failed call and stop for something else.
 */
function failuresOf(
  node: RunAudit.Node,
  t: ReturnType<typeof useTranslations<"Audit.runs">>,
): string[] {
  const attempt = node.attempts?.at(-1);
  const known = MODEL_FAILURES.find((reason) => reason === attempt?.reason);
  const { failure } = node;
  // The attempt says the same and also names the model.
  const repeated = failure?.kind === "model" && failure.step === attempt?.step;
  return [
    ...(failure && !repeated
      ? [
          failure.kind === "model" && failure.reason
            ? t("outcome.causes.model", {
                reason: t(`failureReasons.${failure.reason}`),
              })
            : t(
                `outcome.causes.${failure.kind === "model" ? "modelUnknown" : failure.kind}`,
              ),
        ]
      : []),
    ...(attempt
      ? [
          t("outcome.failedModel", {
            step: attempt.step,
            model: attempt.model ?? t("notRecorded"),
            reason: known ? t(`failureReasons.${known}`) : attempt.reason,
          }),
        ]
      : []),
    ...node.actions
      .filter((action) => action.state === "failed")
      .map((action) =>
        t("outcome.failedTool", { tool: action.tool, step: action.step }),
      ),
    ...node.children
      .filter((child) => child.status === "failed")
      .map((child) => t("outcome.failedChild", { agent: child.agent })),
  ];
}
