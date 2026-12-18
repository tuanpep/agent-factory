"use client";

import { Anchor, Box, Group, Text } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { overviewRows, type OverviewSummary } from "../_lib/summary";
import { AttentionList, Loaded, ModuleCard } from "./overview-module";
import type { Loadable } from "./overview-resources";

export function BrokenAgentsCard({
  resource,
  items,
}: {
  resource: Loadable;
  items: OverviewSummary["brokenAgents"];
}) {
  const t = useTranslations("Overview");
  const { shown, more } = overviewRows(items);
  return (
    <ModuleCard
      title={t("agents.title")}
      description={t("agents.description")}
      count={resource.data === undefined ? undefined : items.length}
      href="/agents"
      shortcut={t("agents.shortcut")}
    >
      <Loaded resource={resource}>
        {items.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("agents.empty")}
          </Text>
        ) : (
          <AttentionList>
            {shown.map((agent) => (
              <Box component="li" key={agent.id}>
                <Group justify="space-between" gap="sm">
                  <Anchor
                    component={Link}
                    href={`/agents/${agent.id}`}
                    size="sm"
                    fw={500}
                  >
                    {agent.name}
                  </Anchor>
                  <Text size="xs" c="red">
                    {t("agents.issues", { count: agent.errorCount })}
                  </Text>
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
