"use client";

import {
  Anchor,
  Badge,
  Button,
  Card,
  Group,
  List,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback } from "react";

import { useAuth } from "../auth/auth-context";
import { LoadState } from "../components/load-state";
import { client } from "../lib/client";
import { useLoad } from "../lib/use-request";
import { isAdmin } from "../toolboxes/review";
import { pendingReviewCount, summarizeOverview } from "./lib";

/** What needs attention across agents, toolboxes and the catalog, from existing list endpoints. */
export function OverviewPage() {
  const t = useTranslations("Overview");
  const { user } = useAuth();
  const admin = isAdmin(user);
  const { data, error } = useLoad(
    useCallback(async () => {
      const [agents, toolboxes, tools, pendingReviews] = await Promise.all([
        client.agent.specs(),
        client.toolbox.list(),
        client.catalog.tools(),
        admin
          ? client.review.queue({ state: "pending" })
          : Promise.resolve(undefined),
      ]);
      return { agents, toolboxes, tools, pendingReviews };
    }, [admin]),
  );

  const summary = data ? summarizeOverview(data) : undefined;
  const pending = summary ? pendingReviewCount(summary, user.role) : 0;
  const hasAttention =
    summary !== undefined &&
    (summary.brokenAgents.length > 0 ||
      summary.unpublishedToolboxes.length > 0 ||
      pending > 0 ||
      summary.mcpNeedsReview.length > 0);

  return (
    <Stack gap="md">
      <PageHeader
        title={t("title")}
        actions={
          <Group gap="xs">
            <Button
              component={Link}
              href="/agents/new"
              size="sm"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("newAgent")}
            </Button>
            <Button
              component={Link}
              href="/toolboxes/new"
              size="sm"
              variant="default"
              leftSection={<IconPlus size={16} aria-hidden />}
            >
              {t("newToolbox")}
            </Button>
          </Group>
        }
      />
      {!data || !summary ? (
        <LoadState error={error} />
      ) : (
        <>
          <Card withBorder padding="md">
            <Stack gap="sm">
              <Title order={2} size="h4">
                {t("attentionTitle")}
              </Title>
              {!hasAttention ? (
                <Text size="sm" c="dimmed">
                  {t("allClear")}
                </Text>
              ) : (
                <Stack gap="sm">
                  {summary.brokenAgents.length > 0 && (
                    <div>
                      <Text size="sm" fw={500}>
                        {t("brokenAgents")}
                      </Text>
                      <List size="sm">
                        {summary.brokenAgents.map(({ spec, errors }) => (
                          <List.Item key={spec.id}>
                            <Anchor
                              component={Link}
                              href={`/agents/${spec.id}`}
                            >
                              {spec.name}
                            </Anchor>{" "}
                            <Text span size="xs" c="dimmed">
                              {t("agentErrors", { count: errors.length })}
                            </Text>
                          </List.Item>
                        ))}
                      </List>
                    </div>
                  )}
                  {summary.unpublishedToolboxes.length > 0 && (
                    <Group justify="space-between">
                      <Anchor component={Link} href="/toolboxes" size="sm">
                        {t("unpublishedToolboxes")}
                      </Anchor>
                      <Badge variant="light" color="gray">
                        {summary.unpublishedToolboxes.length}
                      </Badge>
                    </Group>
                  )}
                  {pending > 0 && (
                    <Group justify="space-between">
                      <Anchor
                        component={Link}
                        href={admin ? "/reviews" : "/toolboxes"}
                        size="sm"
                      >
                        {t("pendingReviews")}
                      </Anchor>
                      <Badge variant="light" color="yellow">
                        {pending}
                      </Badge>
                    </Group>
                  )}
                  {summary.mcpNeedsReview.length > 0 && (
                    <Group justify="space-between">
                      <Anchor component={Link} href="/catalog" size="sm">
                        {t("mcpNeedsReview")}
                      </Anchor>
                      <Badge variant="light" color="red">
                        {summary.mcpNeedsReview.length}
                      </Badge>
                    </Group>
                  )}
                </Stack>
              )}
            </Stack>
          </Card>
          <Stack gap="sm">
            <Title order={2} size="h4">
              {t("summaryTitle")}
            </Title>
            <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="sm">
              <OverviewCard
                href="/agents"
                label={t("agents")}
                count={data.agents.length}
              />
              <OverviewCard
                href="/toolboxes"
                label={t("toolboxes")}
                count={data.toolboxes.length}
              />
              <OverviewCard
                href="/catalog"
                label={t("catalogTools")}
                count={data.tools.length}
              />
            </SimpleGrid>
          </Stack>
        </>
      )}
    </Stack>
  );
}

function OverviewCard({
  href,
  label,
  count,
}: {
  href: string;
  label: string;
  count: number;
}) {
  return (
    <Anchor component={Link} href={href} underline="never" c="inherit">
      <Card withBorder padding="sm">
        <Stack gap={4}>
          <Text size="sm" c="dimmed">
            {label}
          </Text>
          <Title order={3} size="h3">
            {count}
          </Title>
        </Stack>
      </Card>
    </Anchor>
  );
}
