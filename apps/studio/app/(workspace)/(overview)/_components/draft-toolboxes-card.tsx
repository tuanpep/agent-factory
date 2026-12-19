"use client";

import { Anchor, Box, Group, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { EmptyState } from "@/app/_components/empty-state";
import { StatusBadge } from "@/app/_components/status-badge";
import { overviewRows, type OverviewSummary } from "../_lib/summary";
import { AttentionList, Loaded, ModuleCard } from "./overview-module";
import type { Loadable } from "./overview-resources";

export function DraftToolboxesCard({
  resource,
  items,
}: {
  resource: Loadable;
  items: OverviewSummary["draftToolboxes"];
}) {
  const t = useTranslations("Overview");
  const { shown, more } = overviewRows(items);
  return (
    <ModuleCard
      title={t("drafts.title")}
      count={resource.data === undefined ? undefined : items.length}
      href="/toolboxes?published=unpublished"
      shortcut={t("drafts.shortcut")}
    >
      <Loaded resource={resource}>
        {items.length === 0 ? (
          <EmptyState title={t("drafts.empty")} />
        ) : (
          <AttentionList>
            {shown.map((toolbox) => (
              <Box component="li" key={toolbox.id}>
                <Group justify="space-between" gap="sm">
                  <Anchor
                    component={Link}
                    href={`/toolboxes/${toolbox.id}`}
                    size="sm"
                    fw={500}
                  >
                    {toolbox.name}
                  </Anchor>
                  <StatusBadge kind="projection" value="unpublished" />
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
