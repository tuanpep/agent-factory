"use client";

import { Anchor, Box, Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { StatusBadge } from "@/app/_components/status-badge";
import { overviewRows, type OverviewSummary } from "../_lib/summary";
import { AttentionList, Loaded, ModuleCard } from "./overview-module";
import type { Loadable } from "./overview-resources";

export function PendingReviewsCard({
  admin,
  resource,
  items,
}: {
  admin: boolean;
  resource: Loadable;
  items: OverviewSummary["pendingReviews"];
}) {
  const t = useTranslations("Overview");
  const { shown, more } = overviewRows(items);
  return (
    <ModuleCard
      title={t("reviews.title")}
      description={t("reviews.description")}
      count={resource.data === undefined ? undefined : items.length}
      href={admin ? "/reviews" : "/toolboxes"}
      shortcut={t(
        admin ? "reviews.shortcutAdmin" : "reviews.shortcutContributor",
      )}
    >
      <Loaded resource={resource}>
        {items.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t(admin ? "reviews.emptyAdmin" : "reviews.emptyContributor")}
          </Text>
        ) : (
          <AttentionList>
            {shown.map((review) => (
              <Box component="li" key={review.id}>
                <Group justify="space-between" gap="sm">
                  <Anchor
                    component={Link}
                    href={`/toolboxes/${review.toolboxID}`}
                    size="sm"
                    fw={500}
                  >
                    {review.name}
                  </Anchor>
                  {admin ? (
                    <Stack gap={0} align="flex-end">
                      {review.submitterName && (
                        <Text size="xs" c="dimmed">
                          {review.submitterName}
                        </Text>
                      )}
                      {review.version !== undefined && (
                        <Text size="xs" c="dimmed">
                          {t("reviews.version", { version: review.version })}
                        </Text>
                      )}
                    </Stack>
                  ) : (
                    <StatusBadge kind="toolboxReview" value="pending" />
                  )}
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
