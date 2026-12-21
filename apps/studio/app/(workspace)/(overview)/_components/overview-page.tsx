"use client";

import {
  Anchor,
  Badge,
  Button,
  Group,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useFormatter, useTranslations } from "next-intl";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";
import { useResource } from "@/app/_lib/use-request";
import { summarizeOverview } from "../_lib/summary";
import classes from "./overview-page.module.css";

const loadAgents = () => client.agent.specs();
const loadToolboxes = () => client.toolbox.list();
const loadRegistry = () => client.registry.list();
const loadCatalog = () => client.catalog.tools();
const loadPendingReviews = () => client.review.queue({ state: "pending" });
const loadRuns = () => client.run.list();

type Resource = { data: unknown; error: unknown; reload: () => void };
type AttentionRow = {
  id: string;
  name: string;
  href: string;
  detail?: ReactNode;
};

function Result({
  resource,
  children,
}: {
  resource: Resource;
  children: ReactNode;
}) {
  const t = useTranslations("Common");
  if (resource.data !== undefined) return children;
  if (resource.error !== undefined)
    return (
      <LoadState
        error={errorMessage(resource.error)}
        onRetry={resource.reload}
      />
    );
  return (
    <Stack gap="sm" role="status" aria-label={t("loading")}>
      <Skeleton height={16} width="65%" />
      <Skeleton height={16} width="40%" />
    </Stack>
  );
}

function Metric({
  label,
  value,
  note,
  resource,
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  resource: Resource;
}) {
  return (
    <Stack
      component="section"
      aria-label={label}
      gap="sm"
      className="studio-surface"
    >
      <Text c="dimmed">{label}</Text>
      <Result resource={resource}>
        <Text className={classes.metric} fw={600}>
          {value}
        </Text>
        {note}
      </Result>
    </Stack>
  );
}

export function OverviewPage() {
  const t = useTranslations("Overview");
  const format = useFormatter();
  const { user } = useAuth();
  const admin = isAdmin(user);
  const agents = useResource("agent.specs", loadAgents);
  const toolboxes = useResource("toolbox.list", loadToolboxes);
  const registry = useResource("registry.list", loadRegistry);
  const tools = useResource("catalog.tools", loadCatalog);
  const pending = useResource(
    admin ? "review.queue:pending" : "overview:no-review-queue",
    () => (admin ? loadPendingReviews() : Promise.resolve(undefined)),
  );
  const runs = useResource("run.list", loadRuns);
  const [filter, setFilter] = useState("all");
  const summary = summarizeOverview({
    user,
    agents: agents.data ?? [],
    toolboxes: toolboxes.data ?? [],
    registry: registry.data ?? [],
    tools: tools.data ?? [],
    reviews: pending.data,
  });
  const reviewResource = admin ? pending : toolboxes;
  const now = new Date();
  const startOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  // Child usage is already folded into its parent. Count only top-level runs here.
  const topLevelRuns = (runs.data ?? []).filter(
    (run) => run.parentRunID === null,
  );
  const today = topLevelRuns.filter(
    (run) => Date.parse(run.createdAt) >= startOfDay,
  );
  const ended = today.filter((run) => run.status !== "running");
  const completed = ended.filter((run) => run.status === "completed").length;
  const spend = new Map<string, { id: string; name: string; cost: number }>();
  for (const run of topLevelRuns) {
    if (Date.parse(run.createdAt) < startOfMonth) continue;
    const previous = spend.get(run.agentID);
    spend.set(run.agentID, {
      id: run.agentID,
      name: run.agent,
      cost: (previous?.cost ?? 0) + run.usage.cost,
    });
  }
  const rankedSpend = [...spend.values()].sort((a, b) => b.cost - a.cost);
  function currency(amount: number) {
    return format.number(amount, {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 4,
    });
  }

  const categories = [
    {
      key: "broken",
      label: t("triage.broken"),
      color: "red",
      resource: agents,
      rows: summary.brokenAgents.map((agent) => ({
        id: agent.id,
        name: agent.name,
        href: `/agents/${agent.id}`,
        detail: t("agents.issues", { count: agent.errorCount }),
      })),
    },
    {
      key: "reviews",
      label: t("triage.reviews"),
      color: "blue",
      resource: reviewResource,
      rows: summary.pendingReviews.map((review) => ({
        id: review.id,
        name: review.name,
        href: `/toolboxes/${review.toolboxID}?tab=versions`,
        detail: (
          <>
            {review.submitterName && <span>{review.submitterName}</span>}
            {review.submitterName && review.version !== undefined && " · "}
            {review.version !== undefined && (
              <span>{t("reviews.version", { version: review.version })}</span>
            )}
          </>
        ),
      })),
    },
    {
      key: "mcp",
      label: t("triage.mcp"),
      color: "orange",
      resource: tools,
      rows: summary.mcpReviews.map((review) => ({
        id: review.name,
        name: review.name,
        href: `/registry/${review.mcpID}`,
        detail: t("mcp.server", {
          name: `${review.server} (${review.prefix})`,
        }),
      })),
    },
    {
      key: "drafts",
      label: t("triage.drafts"),
      color: "gray",
      resource: toolboxes,
      rows: summary.draftToolboxes.map((draft) => ({
        id: draft.id,
        name: draft.name,
        href: `/toolboxes/${draft.id}`,
        detail: t("triage.unpublished"),
      })),
    },
  ];
  const visible =
    filter === "all"
      ? categories
      : categories.filter(({ key }) => key === filter);
  const allKnown = categories.every(
    ({ resource }) => resource.data !== undefined,
  );
  const allCount = categories.reduce((sum, { rows }) => sum + rows.length, 0);

  return (
    <Stack gap="xl">
      <Stack gap="xs">
        <Text component="time" c="dimmed" dateTime={now.toISOString()}>
          {format.dateTime(now, {
            weekday: "long",
            day: "numeric",
            month: "long",
          })}
        </Text>
        <PageHeader
          title={t("title")}
          actions={
            <>
              <Button
                component={Link}
                href="/toolboxes/new"
                variant={admin ? "default" : "filled"}
                className="studio-touch"
              >
                {t("actions.newToolbox")}
              </Button>
              {admin && (
                <Button
                  component={Link}
                  href="/agents/new"
                  variant="filled"
                  className="studio-touch"
                  leftSection={<IconPlus size={16} aria-hidden />}
                >
                  {t("actions.newAgent")}
                </Button>
              )}
            </>
          }
        />
      </Stack>
      <SimpleGrid cols={{ base: 2, lg: 4 }} spacing="md">
        <Metric
          label={t("cards.agents")}
          value={format.number(summary.counts.agents)}
          resource={agents}
          note={
            <Anchor component={Link} href="/agents" c="red" size="xs">
              {t("triage.brokenCount", { count: summary.brokenAgents.length })}
            </Anchor>
          }
        />
        <Metric
          label={t("triage.runsToday")}
          value={format.number(today.length)}
          resource={runs}
        />
        <Metric
          label={t("triage.successRate")}
          value={
            ended.length
              ? format.number(completed / ended.length, {
                  style: "percent",
                  maximumFractionDigits: 1,
                })
              : "—"
          }
          resource={runs}
          note={
            <Text size="xs" c="dimmed">
              {t("triage.unsuccessful", { count: ended.length - completed })}
            </Text>
          }
        />
        <Metric
          label={t("reviews.title")}
          value={format.number(summary.pendingReviews.length)}
          resource={reviewResource}
          note={
            <Anchor
              component={Link}
              size="xs"
              href={admin ? "/reviews" : "/toolboxes"}
            >
              {t(
                admin ? "reviews.shortcutAdmin" : "reviews.shortcutContributor",
              )}
            </Anchor>
          }
        />
      </SimpleGrid>
      <div className={classes.workbench}>
        <section
          className={`studio-surface ${classes.queue}`}
          aria-labelledby="attention-title"
        >
          <Group justify="space-between" px="lg" py="lg">
            <Title order={2} size="h4" id="attention-title">
              {t("triage.title")}
            </Title>
            <div
              role="group"
              aria-label={t("triage.filters")}
              className={classes.filters}
            >
              {[
                {
                  key: "all",
                  label: t("triage.all"),
                  count: allKnown ? allCount : undefined,
                },
                ...categories.map(({ key, label, rows, resource }) => ({
                  key,
                  label,
                  count: resource.data === undefined ? undefined : rows.length,
                })),
              ].map(({ key, label, count }) => (
                <button
                  key={key}
                  type="button"
                  className="studio-touch"
                  aria-pressed={key === filter}
                  onClick={() => setFilter(key)}
                >
                  {label}
                  {count === undefined ? "" : ` ${format.number(count)}`}
                </button>
              ))}
            </div>
          </Group>
          {visible.map(({ key, label, color, rows, resource }) => (
            <AttentionRows
              key={key}
              label={label}
              color={color}
              rows={rows}
              resource={resource}
            />
          ))}
          {visible.every(
            ({ rows, resource }) =>
              resource.data !== undefined && rows.length === 0,
          ) && (
            <Text c="dimmed" px="lg" py="xl">
              {t("triage.clear")}
            </Text>
          )}
          <Group px="lg" py="md" className={classes.footer}>
            {admin && (
              <Anchor component={Link} href="/audit">
                {t("triage.activity")}
              </Anchor>
            )}
            <Anchor component={Link} href="/toolboxes">
              {t("drafts.shortcut")}
            </Anchor>
          </Group>
        </section>
        <Stack gap="lg">
          <Stack
            component="section"
            gap="lg"
            className="studio-surface"
            aria-labelledby="recent-runs-title"
          >
            <Group justify="space-between">
              <Title order={2} size="h4" id="recent-runs-title">
                {t("triage.recent")}
              </Title>
              {admin && (
                <Anchor component={Link} href="/audit/runs">
                  {t("triage.allRuns")}
                </Anchor>
              )}
            </Group>
            <Result resource={runs}>
              {topLevelRuns.length === 0 ? (
                <Text c="dimmed">{t("triage.noRuns")}</Text>
              ) : (
                topLevelRuns
                  .toSorted((a, b) => b.createdAt.localeCompare(a.createdAt))
                  .slice(0, 5)
                  .map((run) => (
                    <Group key={run.id} justify="space-between" wrap="nowrap">
                      <Group gap="sm" wrap="nowrap" miw={0}>
                        <span
                          className={classes.dot}
                          data-status={run.status}
                          aria-hidden
                        />
                        <Stack gap={0} miw={0}>
                          {admin ? (
                            <Anchor
                              component={Link}
                              href={`/audit/runs?run=${encodeURIComponent(run.id)}`}
                              style={{ overflowWrap: "anywhere" }}
                            >
                              {run.agent}
                            </Anchor>
                          ) : (
                            <Text style={{ overflowWrap: "anywhere" }}>
                              {run.agent}
                            </Text>
                          )}
                          <Text c="dimmed" size="xs">
                            {t(`triage.status.${run.status}`)} ·{" "}
                            {t("triage.calls", { count: run.toolCalls })}
                          </Text>
                        </Stack>
                      </Group>
                      <Text size="xs">{currency(run.usage.cost)}</Text>
                    </Group>
                  ))
              )}
            </Result>
          </Stack>
          <Stack
            component="section"
            className="studio-surface"
            aria-labelledby="spend-title"
          >
            <Title order={2} size="h4" id="spend-title">
              {t("triage.spend")}
            </Title>
            <Result resource={runs}>
              <Text className={classes.metric} fw={600}>
                {currency(rankedSpend.reduce((sum, row) => sum + row.cost, 0))}
              </Text>
              {rankedSpend.slice(0, 3).map(({ id, name, cost }) => (
                <Group key={id} justify="space-between">
                  <Text>{name}</Text>
                  <Text>{currency(cost)}</Text>
                </Group>
              ))}
            </Result>
            <Anchor component={Link} href="/usage">
              {t("triage.usage")}
            </Anchor>
          </Stack>
          <Group gap="lg" px="xs">
            <Anchor component={Link} href="/catalog">
              {t("cards.catalog")}
            </Anchor>
            <Anchor component={Link} href="/registry">
              {t("cards.registry")}
            </Anchor>
            {registry.error !== undefined && (
              <Result resource={registry}>{null}</Result>
            )}
          </Group>
        </Stack>
      </div>
    </Stack>
  );
}

function AttentionRows({
  label,
  color,
  rows,
  resource,
}: {
  label: string;
  color: string;
  rows: AttentionRow[];
  resource: Resource;
}) {
  if (resource.data === undefined)
    return (
      <div className={classes.footer}>
        <Result resource={resource}>{null}</Result>
      </div>
    );
  if (!rows.length) return null;
  return (
    <ul className={classes.rows} aria-label={label}>
      {rows.map(({ id, name, href, detail }) => (
        <li key={id}>
          <Anchor
            component={Link}
            href={href}
            className={classes.row}
            underline="never"
            c="inherit"
            aria-label={name}
          >
            <Badge variant="light" color={color}>
              {label}
            </Badge>
            <div>
              <Text fw={600}>{name}</Text>
              {detail && (
                <Text c="dimmed" size="xs">
                  {detail}
                </Text>
              )}
            </div>
            <span aria-hidden className={classes.arrow}>
              ›
            </span>
          </Anchor>
        </li>
      ))}
    </ul>
  );
}
