"use client";

import { Alert, Text } from "@mantine/core";
import { IconX } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

/** Why a tool call must not be read as having succeeded. */
export type ToolIssue =
  "declined" | "blocked" | "notConnected" | "notRun" | "failed" | "noResult";

/** What the events state about one call. */
export type ToolFacts = {
  output?: string;
  isError?: boolean;
  /** `tool.finished.approval`. */
  approval?: "allowed" | "denied" | "rejected" | "none";
  /** A person, or a timeout, answered the approval ask with `reject`. */
  declined?: boolean;
  /** The connect ask ended without a connection. */
  notConnected?: boolean;
  /** `tool.finished.notRun`: why the call never ran. */
  notRun?: string;
};

// Events stored before `notRun` record a call that never ran as a successful result; only its text says otherwise.
const NOT_RUN = [
  "Cancelled: the run was cancelled before this call ran.",
  "Not run: the previous run ended before this call was answered.",
];

/** Null when the events do not say the call went wrong. `ended` marks a run that will report nothing more. */
export function toolIssue(call: ToolFacts, ended: boolean): ToolIssue | null {
  if (call.approval === "denied") return "blocked";
  // Outranks a `reject`: cancelling a run answers its pending ask, and nobody declined anything.
  if (call.notRun === "cancelled" || call.notRun === "stopped") return "notRun";
  if (call.declined || call.approval === "rejected") return "declined";
  if (call.notConnected) return "notConnected";
  if (call.output === undefined) return ended ? "noResult" : null;
  if (NOT_RUN.includes(call.output)) return "notRun";
  return call.isError ? "failed" : null;
}

const DETAIL_LENGTH = 200;

/** The calls that did not succeed, so an answer that claims otherwise is not read alone. */
export function RunToolIssues({
  calls,
  ended,
}: {
  calls: readonly (ToolFacts & { id: string; tool: string })[];
  ended: boolean;
}) {
  const t = useTranslations("RunOutcome");
  const issues = calls.flatMap((call) => {
    const issue = toolIssue(call, ended);
    return issue ? [{ ...call, issue }] : [];
  });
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
          {t(`issue.${call.issue}`)}
          {/* A failure's own words matter: a timeout leaves open whether the action happened. */}
          {call.issue === "failed" && call.output
            ? ` — ${call.output.slice(0, DETAIL_LENGTH)}`
            : ""}
        </Text>
      ))}
    </Alert>
  );
}
