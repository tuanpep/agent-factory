"use client";

import { Card, Group, Stack, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useFormatter, useTranslations } from "next-intl";

import { FormSection } from "@/app/_components/form-section";
import { StatusBadge } from "@/app/_components/status-badge";
import { formatDateTimeValue } from "@/app/_lib/format";
import { hashMatchState } from "../../_lib/toolbox-diff";

export function VersionStatusCard({ detail }: { detail: Toolbox.Detail }) {
  const t = useTranslations("Toolboxes.versions");
  const format = useFormatter();
  const matchState = hashMatchState(detail);

  return (
    <FormSection
      id="versions-status"
      title={t("status.title")}
      description={t("status.description")}
    >
      <Card withBorder padding="sm" radius="sm">
        <Stack gap="xs">
          <Group gap="xs" wrap="wrap">
            {detail.publishedVersion === null ? (
              <StatusBadge kind="projection" value="unpublished" />
            ) : (
              <>
                <StatusBadge kind="projection" value="published" />
                <Text size="sm" fw={500}>
                  {t("status.version", { version: detail.publishedVersion })}
                </Text>
              </>
            )}
            {matchState && <StatusBadge kind="projection" value={matchState} />}
            <Text size="sm" c="dimmed">
              {t("status.draftVersion", { version: detail.draftVersion })}
            </Text>
          </Group>
          {detail.publishedAt && (
            <Text size="xs" c="dimmed">
              <time dateTime={detail.publishedAt}>
                {t("status.publishedAt", {
                  value: formatDateTimeValue(
                    detail.publishedAt,
                    format.dateTime,
                  ),
                })}
              </time>
            </Text>
          )}
          <Stack gap={4}>
            <Text size="sm">
              <Text span fw={600}>
                {t("status.draftHash")}:
              </Text>{" "}
              <Text
                span
                ff="monospace"
                size="xs"
                style={{ wordBreak: "break-all" }}
              >
                {detail.draftHash}
              </Text>
            </Text>
            <Text size="sm">
              <Text span fw={600}>
                {t("status.publishedHash")}:
              </Text>{" "}
              {detail.publishedHash === null ? (
                <Text span c="dimmed">
                  {t("status.notPublished")}
                </Text>
              ) : (
                <Text
                  span
                  ff="monospace"
                  size="xs"
                  style={{ wordBreak: "break-all" }}
                >
                  {detail.publishedHash}
                </Text>
              )}
            </Text>
          </Stack>
        </Stack>
      </Card>
    </FormSection>
  );
}
