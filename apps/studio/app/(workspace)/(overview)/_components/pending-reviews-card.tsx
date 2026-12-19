"use client";

import { Anchor, Box, Group, Stack, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { EmptyState } from "@/app/_components/empty-state";
import { StatusBadge } from "@/app/_components/status-badge";
import { overviewRows, type OverviewSummary } from "../_lib/summary";
import { AttentionList, Loaded, ModuleCard } from "./overview-module";
import type { Loadable } from "./overview-resources";

export function PendingReviewsCard({
  admin,
  resource,
  items,
  userID,
}: {
  admin: boolean;
  resource: Loadable;
  items: OverviewSummary["pendingReviews"];
  userID: string;
}) {
  const t = useTranslations("Overview");
  const { shown, more } = overviewRows(items);
  const href = admin
    ? "/reviews"
    : `/toolboxes?review=pending&owner=${encodeURIComponent(userID)}`;
  return (
    <ModuleCard
      title={t("reviews.title")}
      count={resource.data === undefined ? undefined : items.length}
      href={href}
      shortcut={t(
        admin ? "reviews.shortcutAdmin" : "reviews.shortcutContributor",
      )}
    >
      <Loaded resource={resource}>
        {items.length === 0 ? (
          <EmptyState
            title={t(admin ? "reviews.emptyAdmin" : "reviews.emptyContributor")}
          />
        ) : (
          <AttentionList>
            {shown.map((review) => (
              <Box component="li" key={review.id}>
                <Group justify="space-between" gap="sm">
                  <Anchor
                    component={Link}
                    href={`/toolboxes/${review.toolboxID}?tab=versions`}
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
