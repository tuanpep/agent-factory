"use client";

import { Alert, Stack, Text } from "@mantine/core";
import type { Agent } from "@xone/contracts/agent";
import { Memory } from "@xone/contracts/memory";
import type { Retention } from "@xone/contracts/retention";
import { useTranslations } from "next-intl";

/** The administrator's memory rule that applies to this person; nothing when there is none. */
export function MemoryRuleNotice({
  rule,
  agents,
}: {
  rule: Retention.MemoryRule;
  agents: Agent.Summary[];
}) {
  const t = useTranslations("Agent");
  const { rules, period } = rule;
  const blocked = agents
    .filter((agent) => rules.blockedAgentIDs.includes(agent.id))
    .map((agent) => agent.name);
  const lines = !rules.allowed
    ? [t("memoryRuleOff")]
    : [
        ...(rules.personal ? [] : [t("memoryRuleNoPersonal")]),
        ...(rules.kinds.length < Memory.Kind.options.length
          ? [
              t("memoryRuleKinds", {
                kinds: rules.kinds
                  .map((kind) => t(`memoryRuleKind.${kind}`))
                  .join(", "),
              }),
            ]
          : []),
        ...(period?.kind === "days"
          ? [t("memoryRulePeriod", { days: period.days })]
          : []),
        ...(blocked.length
          ? [t("memoryRuleBlocked", { agents: blocked.join(", ") })]
          : []),
      ];
  if (!lines.length) return null;
  return (
    <Alert color="blue" p="xs">
      <Stack gap={2}>
        {lines.map((line) => (
          <Text key={line} size="sm">
            {line}
          </Text>
        ))}
      </Stack>
    </Alert>
  );
}
