"use client";

import { Anchor, Box, Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { StatusBadge } from "@/app/_components/status-badge";
import { overviewRows, type OverviewSummary } from "../_lib/summary";
import { AttentionList, Loaded, ModuleCard } from "./overview-module";
import type { Loadable } from "./overview-resources";

export function McpReviewsCard({
  resource,
  items,
}: {
  resource: Loadable;
  items: OverviewSummary["mcpReviews"];
}) {
  const t = useTranslations("Overview");
  const { shown, more } = overviewRows(items);
  return (
    <ModuleCard
      title={t("mcp.title")}
      description={t("mcp.description")}
      count={resource.data === undefined ? undefined : items.length}
      href="/catalog"
      shortcut={t("mcp.shortcut")}
    >
      <Loaded resource={resource}>
        {items.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("mcp.empty")}
          </Text>
        ) : (
          <AttentionList>
            {shown.map((review) => (
              <Box component="li" key={review.name}>
                <Group justify="space-between" gap="sm" wrap="nowrap">
                  <Stack gap={0} miw={0}>
                    <Anchor
                      component={Link}
                      href={`/registry/${review.mcpID}`}
                      size="sm"
                      fw={500}
                    >
                      {review.name}
                    </Anchor>
                    <Text size="xs" c="dimmed">
                      {t("mcp.server", {
                        name: `${review.server} (${review.prefix})`,
                      })}
                    </Text>
                  </Stack>
                  <StatusBadge kind="mcpReview" value={review.reviewState} />
                </Group>
              </Box>
            ))}
            {more > 0 && (
              <Box component="li">
                <Text size="xs" c="dimmed">
                  {t("more", { count: more })}
                </Text>
              </Box>
            )}
          </AttentionList>
        )}
      </Loaded>
    </ModuleCard>
  );
}
