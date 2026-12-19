"use client";

import { Badge, Group, Text } from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { useTranslations } from "next-intl";

import { StatusBadge } from "@/app/_components/status-badge";
import { hashMatchState } from "../../_lib/toolbox-diff";

/** Header meta for a saved toolbox: publish, review and draft-match state. */
export function ToolboxEditorMeta({
  detail,
  enabled,
}: {
  detail: Toolbox.Detail;
  enabled: boolean;
}) {
  const tEditor = useTranslations("Toolboxes.editor");
  const matchState = hashMatchState(detail);
  return (
    <Group gap="xs" wrap="wrap">
      {detail.publishedVersion === null ? (
        <StatusBadge kind="projection" value="unpublished" />
      ) : (
        <Group gap={4} wrap="nowrap">
          <StatusBadge kind="projection" value="published" />
          <Text size="sm" fw={500}>
            {tEditor("meta.publishedVersion", {
              version: detail.publishedVersion,
            })}
          </Text>
        </Group>
      )}
      {matchState && <StatusBadge kind="projection" value={matchState} />}
      {detail.reviewState ? (
        <StatusBadge kind="toolboxReview" value={detail.reviewState} />
      ) : (
        <Text size="sm" c="dimmed">
          {tEditor("meta.noReview")}
        </Text>
      )}
      <Badge variant="light" color={enabled ? "green" : "gray"}>
        {tEditor(enabled ? "meta.enabled" : "meta.disabled")}
      </Badge>
    </Group>
  );
}
