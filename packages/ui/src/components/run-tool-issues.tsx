"use client";

import { Alert, Text } from "@mantine/core";
import { IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

/** Why a tool call must not be read as having succeeded. */
export type ToolProblem =
  | "declined"
  | "blocked"
  | "notConnected"
  | "notRun"
  | "heldBack"
  | "readFailed"
  | "failed"
  | "noResult"
  | "interrupted";

/** The calls that did not succeed, so an answer that claims otherwise is not read alone. */
export function RunToolIssues({
  issues,
}: {
  issues: readonly {
    id: string;
    tool: string;
    problem: ToolProblem;
    detail?: string;
  }[];
}) {
  const t = useTranslations("RunOutcome");
  if (issues.length === 0) return null;
  return (
    <Alert
      role="group"
      color="red"
      title={t("toolIssues")}
      icon={<IconX size={18} aria-hidden />}
    >
      {issues.map((call) => (
        <Text key={call.id} size="sm" style={{ overflowWrap: "anywhere" }}>
          <Text span ff="monospace" size="sm">
            {call.tool}
          </Text>
          {": "}
          {t(`issue.${call.problem}`)}
          {call.detail ? ` — ${call.detail}` : ""}
        </Text>
      ))}
    </Alert>
  );
}
