"use client";

import { List, Stack, Text } from "@mantine/core";
import type { Agent } from "@xone/contracts/agent";
import { useTranslations } from "next-intl";

import { FormSection } from "@/app/_components/form-section";

/** What the saved agent will run with, as the server compiled it. */
export function EffectiveConfiguration({
  effective,
  saved,
}: {
  effective?: Agent.Effective;
  saved: boolean;
}) {
  const t = useTranslations("Agents.effective");

  if (!effective) {
    return (
      <FormSection
        id="effective"
        title={t("title")}
        description={t("savedOnly")}
      >
        <Text size="sm" c="dimmed">
          {t(saved ? "unavailable" : "unsaved")}
        </Text>
      </FormSection>
    );
  }

  const {
    maxSteps,
    runTokenBudget,
    completionTokenLimit,
    ceiling,
    riskSummary,
  } = effective;
  const riskCount = (
    risk: "read" | "write" | "destructive",
    action: "allow" | "ask" | "deny",
  ) => riskSummary?.[risk][action] ?? 0;
  const riskTotal = (risk: "read" | "write" | "destructive") =>
    riskCount(risk, "allow") + riskCount(risk, "ask") + riskCount(risk, "deny");
  // The compiler preserves repeated references; count occurrences per block, not positions in the list.
  const occurrences = new Map<string, number>();
  const promptComponents = effective.promptComponents.map((part) => {
    if (part.kind !== "block") {
      return {
        key: part.kind,
        label: t(`promptPart.${part.kind}`),
      };
    }
    const occurrence = (occurrences.get(part.id) ?? 0) + 1;
    occurrences.set(part.id, occurrence);
    return {
      key: `${part.id}:${occurrence}`,
      label: t("block", { name: part.name }),
    };
  });

  return (
    <FormSection id="effective" title={t("title")} description={t("savedOnly")}>
      <Stack gap="xs" style={{ overflowWrap: "anywhere" }}>
        <Text size="sm">{t("model", { name: effective.model })}</Text>
        <Text size="sm">
          {t("steps", { value: maxSteps.value, source: t(maxSteps.source) })}
        </Text>
        <Text size="sm">
          {runTokenBudget.source === "agent"
            ? t("runTokens", {
                value: runTokenBudget.value,
                source: t("agent"),
              })
            : t("noRunBudget")}
        </Text>
        {completionTokenLimit && (
          <Text size="sm">
            {t("completionTokens", {
              value: completionTokenLimit.value,
              source: t(completionTokenLimit.source),
            })}
          </Text>
        )}
        <Text size="sm">
          {t("tools", { names: effective.tools.join(", ") || t("none") })}
        </Text>
        <Text size="sm" fw={500}>
          {t("promptComponents")}
        </Text>
        {promptComponents.length > 0 ? (
          <List size="sm" type="ordered">
            {promptComponents.map(({ key, label }) => (
              <List.Item key={key}>{label}</List.Item>
            ))}
          </List>
        ) : (
          <Text size="sm">{t("none")}</Text>
        )}
        <Text size="sm">
          {t("policies", {
            names:
              [
                ...effective.policies,
                ...(effective.ownRules ? [t("ownRules")] : []),
              ].join(", ") || t("none"),
          })}
        </Text>
        <Text size="sm">
          {t("ceiling", {
            name: ceiling.source === "registry" ? ceiling.name : t("server"),
          })}
        </Text>
        {riskSummary && (
          <>
            <Text size="sm" fw={500}>
              {t("riskSummaryTitle")}
            </Text>
            <Text size="sm">
              {t("riskSummaryRead", {
                count: riskTotal("read"),
                allow: riskCount("read", "allow"),
                ask: riskCount("read", "ask"),
                deny: riskCount("read", "deny"),
              })}
            </Text>
            <Text size="sm">
              {t("riskSummaryWrite", {
                count: riskTotal("write"),
                allow: riskCount("write", "allow"),
                ask: riskCount("write", "ask"),
                deny: riskCount("write", "deny"),
              })}
            </Text>
            <Text size="sm">
              {t("riskSummaryDestructive", {
                count: riskTotal("destructive"),
                allow: riskCount("destructive", "allow"),
                ask: riskCount("destructive", "ask"),
                deny: riskCount("destructive", "deny"),
              })}
            </Text>
          </>
        )}
        <Text size="sm" c="dimmed">
          {t("permissionNote")}
        </Text>
      </Stack>
    </FormSection>
  );
}
