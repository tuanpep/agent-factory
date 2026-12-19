"use client";

import { Group, Stack, Text } from "@mantine/core";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { useFormatter, useTranslations } from "next-intl";

import { StatusBadge } from "@/app/_components/status-badge";
import { formatDateTimeValue } from "@/app/_lib/format";

export function ReviewRecordDetails({
  record,
}: {
  record: ToolboxReview.Record;
}) {
  const t = useTranslations("Toolboxes.versions");
  const format = useFormatter();
  return (
    <Stack gap={4}>
      <Group gap="xs" wrap="wrap">
        <Text size="sm" fw={500}>
          {t("review.version", { version: record.version })}
        </Text>
        <StatusBadge kind="toolboxReview" value={record.state} />
      </Group>
      <Text size="sm">
        {t("review.submittedBy", { name: record.submitterName })}
      </Text>
      <Text size="xs" c="dimmed">
        <time dateTime={record.createdAt}>
          {t("review.submittedAt", {
            value: formatDateTimeValue(record.createdAt, format.dateTime),
          })}
        </time>
      </Text>
      {record.note && (
        <Text size="sm">{t("review.recordNote", { value: record.note })}</Text>
      )}
      {record.reviewerName && (
        <Text size="sm">
          {t("review.reviewedBy", { name: record.reviewerName })}
        </Text>
      )}
      {record.decidedAt && (
        <Text size="xs" c="dimmed">
          <time dateTime={record.decidedAt}>
            {t("review.decidedAt", {
              value: formatDateTimeValue(record.decidedAt, format.dateTime),
            })}
          </time>
        </Text>
      )}
      {record.decisionNote && (
        <Text size="sm">
          {t("review.recordDecisionNote", { value: record.decisionNote })}
        </Text>
      )}
      {record.publishedVersion !== null && (
        <Text size="sm">
          {t("review.publishedVersion", { version: record.publishedVersion })}
        </Text>
      )}
    </Stack>
  );
}
