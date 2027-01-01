"use client";

import {
  Alert,
  Badge,
  Card,
  Code,
  Group,
  List,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import type { Promotion } from "@xone/contracts/promotion";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Stack gap={4}>
      <Title order={2} size="h5">
        {title}
      </Title>
      {children}
    </Stack>
  );
}

/** Test results, marked outdated when the candidate changed after they ran. */
export function PromotionResults({ promotion }: { promotion: Promotion.Info }) {
  const t = useTranslations("PromotionSummary");
  const { results } = promotion;
  if (!results) return <Text size="sm">{t("noResults")}</Text>;
  const outdated = results.revision !== promotion.revision;
  return (
    <Stack gap={4}>
      {outdated && (
        <Alert color="yellow" role="status">
          {t("outdated")}
        </Alert>
      )}
      {results.cases.map((entry, index) => (
        <Group key={index} gap="xs" wrap="nowrap">
          <Badge
            color={
              outdated ? "gray" : entry.status === "passed" ? "teal" : "red"
            }
            variant="light"
          >
            {t(entry.status === "passed" ? "passed" : "notPassed")}
          </Badge>
          <Text size="sm">
            {entry.name}
            {entry.detail ? `: ${entry.detail}` : ""}
          </Text>
        </Group>
      ))}
    </Stack>
  );
}

/** What a builder and an approver read about a candidate: exactly the version that would be shared. */
export function PromotionSummary({ promotion }: { promotion: Promotion.Info }) {
  const t = useTranslations("PromotionSummary");
  const { spec } = promotion.candidate;
  const reads = promotion.abilities.filter(
    (ability) => ability.kind === "read",
  );
  const changes = promotion.abilities.filter(
    (ability) => ability.kind !== "read",
  );
  return (
    <Card withBorder padding="md">
      <Stack gap="md">
        {promotion.warnings.length > 0 && (
          <Alert color="yellow" title={t("warnings")}>
            {promotion.warnings.map((warning) => (
              <Text key={warning} size="sm">
                {warning}
              </Text>
            ))}
          </Alert>
        )}
        <Section title={t("purpose")}>
          <Text size="sm">{promotion.purpose}</Text>
        </Section>
        <Section title={t("people")}>
          <Text size="sm">{t("creator", { name: promotion.creatorName })}</Text>
          <Text size="sm">{t("owner", { name: promotion.ownerName })}</Text>
          <Text size="sm">
            {t("backup", { name: promotion.backupOwnerName ?? t("none") })}
          </Text>
          <Text size="sm">{t(`audience.${promotion.audience.kind}`)}</Text>
        </Section>
        <Section title={t("description")}>
          <Text size="sm">{spec.description || t("none")}</Text>
        </Section>
        <Section title={t("instructions")}>
          <Code block style={{ whiteSpace: "pre-wrap" }}>
            {spec.prompt || t("none")}
          </Code>
        </Section>
        <Section title={t("reads")}>
          <Text size="sm">
            {reads.map((ability) => ability.name).join(", ") || t("none")}
          </Text>
        </Section>
        <Section title={t("changes")}>
          <Text size="sm">
            {changes.map((ability) => ability.name).join(", ") || t("none")}
          </Text>
        </Section>
        <Section title={t("examples")}>
          {promotion.candidate.cases.length === 0 && (
            <Text size="sm">{t("none")}</Text>
          )}
          {promotion.candidate.cases.map((testCase, index) => (
            <Stack key={index} gap={2}>
              <Text size="sm" fw={500}>
                {testCase.name}
              </Text>
              {[
                testCase.task,
                ...(testCase.conversation?.type === "scripted"
                  ? testCase.conversation.turns
                  : []),
              ].map((message, at) => (
                <Text key={at} size="sm" style={{ whiteSpace: "pre-wrap" }}>
                  {message}
                </Text>
              ))}
            </Stack>
          ))}
        </Section>
        <Section title={t("results")}>
          <PromotionResults promotion={promotion} />
        </Section>
        <Section title={t("contributors")}>
          <List size="sm">
            <List.Item>{promotion.creatorName}</List.Item>
            {promotion.contributions.map((entry) => (
              <List.Item key={entry.at}>
                {t("contribution", {
                  name: entry.name,
                  fields: entry.fields
                    .map((field) =>
                      t.has(`fields.${field}`) ? t(`fields.${field}`) : field,
                    )
                    .join(", "),
                })}
              </List.Item>
            ))}
          </List>
        </Section>
      </Stack>
    </Card>
  );
}
