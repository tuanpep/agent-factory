"use client";

import {
  Alert,
  Anchor,
  Badge,
  Box,
  Button,
  Card,
  Group,
  SimpleGrid,
  Skeleton,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { IconPlus } from "@tabler/icons-react";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Auth } from "@xone/contracts/auth";
import type { Catalog } from "@xone/contracts/catalog";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { PageContainer } from "@/app/_components/page-container";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { isAdmin } from "@/app/_lib/roles";
import { Keys } from "@/app/_lib/keys";
import { useResource, type ResourceState } from "@/app/_lib/use-request";
import { summarizeOverview, type OverviewSummary } from "../_lib/summary";

const MAX_ROWS = 5;

const loadAgents = () => client.agent.specs();
const loadToolboxes = () => client.toolbox.list();
const loadRegistry = () => client.registry.list();
const loadCatalog = () => client.catalog.tools();
const loadPendingReviews = () => client.review.queue({ state: "pending" });

type Resource<T> = ResourceState<T> & { reload: () => void };

type Loadable = {
  data: unknown;
  error: unknown;
  reload: () => void;
};

type OverviewResources = {
  agents: Resource<AgentSpec.Detail[]>;
  toolboxes: Resource<Toolbox.Summary[]>;
  registry: Resource<Registry.Summary[]>;
  tools: Resource<Catalog.Tool[]>;
};

function RowsSkeleton() {
  const t = useTranslations("Common");
  return (
    <Stack gap="xs" role="status" aria-label={t("loading")}>
      {[0, 1, 2].map((row) => (
        <Skeleton
          key={row}
          height={16}
          width={`${70 - row * 10}%`}
          aria-hidden
        />
      ))}
    </Stack>
  );
}

function ModuleError({
  error,
  onRetry,
}: {
  error: unknown;
  onRetry: () => void;
}) {
  const t = useTranslations("Common");
  return (
    <Alert color="red" title={t("loadFailed")}>
      <Stack gap="sm">
        <Text size="sm">{errorMessage(error)}</Text>
        <Button variant="default" size="xs" w="fit-content" onClick={onRetry}>
          {t("retry")}
        </Button>
      </Stack>
    </Alert>
  );
}

function Loaded({
  resource,
  children,
}: {
  resource: Loadable;
  children: ReactNode;
}) {
  if (resource.data === undefined) {
    return resource.error === undefined ? (
      <RowsSkeleton />
    ) : (
      <ModuleError error={resource.error} onRetry={resource.reload} />
    );
  }
  return <>{children}</>;
}

function AttentionList({ children }: { children: ReactNode }) {
  return (
    <Stack
      component="ul"
      gap="xs"
      style={{ listStyle: "none", margin: 0, padding: 0 }}
    >
      {children}
    </Stack>
  );
}

function ModuleCard({
  title,
  description,
  count,
  href,
  shortcut,
  children,
}: {
  title: string;
  description: string;
  count?: number;
  href: string;
  shortcut: string;
  children: ReactNode;
}) {
  const t = useTranslations("Overview");
  return (
    <Card
      component="section"
      aria-label={title}
      withBorder
      padding="md"
      radius="sm"
    >
      <Stack gap="sm">
        <Group justify="space-between" align="flex-start" gap="sm" wrap="wrap">
          <Stack gap={4} miw={0}>
            <Title order={2} size="h4">
              {title}
            </Title>
            <Text size="sm" c="dimmed">
              {description}
            </Text>
          </Stack>
          <Group gap="sm" wrap="nowrap">
            {count !== undefined && (
              <Badge variant="light" color="gray">
                {t("total", { count })}
              </Badge>
            )}
            <Anchor component={Link} href={href} size="sm">
              {shortcut}
            </Anchor>
          </Group>
        </Group>
        {children}
      </Stack>
    </Card>
  );
}

function CountCard({
  title,
  href,
  count,
  resource,
}: {
  title: string;
  href: string;
  count: number;
  resource: Loadable;
}) {
  const t = useTranslations("Overview");
  const tCommon = useTranslations("Common");
  const failed = resource.data === undefined && resource.error !== undefined;
  const loading = resource.data === undefined && !failed;

  return (
    <Card withBorder padding="md" radius="sm">
      <Stack gap="xs" h="100%" justify="space-between">
        <Text size="sm" c="dimmed" fw={500}>
          {title}
        </Text>
        {failed ? (
          <Stack gap="xs">
            <Text size="xs" fw={500}>
              {tCommon("loadFailed")}
            </Text>
            <Text size="xs" c="red">
              {errorMessage(resource.error)}
            </Text>
            <Button
              variant="default"
              size="xs"
              w="fit-content"
              onClick={resource.reload}
            >
              {tCommon("retry")}
            </Button>
          </Stack>
        ) : loading ? (
          <Box role="status" aria-label={tCommon("loading")}>
            <Skeleton height={32} width={72} aria-hidden />
          </Box>
        ) : (
          <Title order={2} size="h2">
            {count}
          </Title>
        )}
        <Anchor component={Link} href={href} size="sm">
          {t("cards.open", { name: title })}
        </Anchor>
      </Stack>
    </Card>
  );
}

function QuickActions({ admin }: { admin: boolean }) {
  const t = useTranslations("Overview");
  return (
    <>
      {admin && (
        <Button
          component={Link}
          href="/agents/new"
          leftSection={<IconPlus size={16} aria-hidden />}
        >
          {t("actions.newAgent")}
        </Button>
      )}
      <Button
        component={Link}
        href="/toolboxes/new"
        variant={admin ? "default" : undefined}
        leftSection={<IconPlus size={16} aria-hidden />}
      >
        {t("actions.newToolbox")}
      </Button>
    </>
  );
}

function BrokenAgentsCard({
  resource,
  items,
}: {
  resource: Loadable;
  items: OverviewSummary["brokenAgents"];
}) {
  const t = useTranslations("Overview");
  const shown = items.slice(0, MAX_ROWS);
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
            {items.length > MAX_ROWS && (
              <Box component="li">
                <Text size="xs" c="dimmed">
                  {t("more", { count: items.length - MAX_ROWS })}
                </Text>
              </Box>
            )}
          </AttentionList>
        )}
      </Loaded>
    </ModuleCard>
  );
}

function DraftToolboxesCard({
  resource,
  items,
}: {
  resource: Loadable;
  items: OverviewSummary["draftToolboxes"];
}) {
  const t = useTranslations("Overview");
  const shown = items.slice(0, MAX_ROWS);
  return (
    <ModuleCard
      title={t("drafts.title")}
      description={t("drafts.description")}
      count={resource.data === undefined ? undefined : items.length}
      href="/toolboxes"
      shortcut={t("drafts.shortcut")}
    >
      <Loaded resource={resource}>
        {items.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("drafts.empty")}
          </Text>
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
            {items.length > MAX_ROWS && (
              <Box component="li">
                <Text size="xs" c="dimmed">
                  {t("more", { count: items.length - MAX_ROWS })}
                </Text>
              </Box>
            )}
          </AttentionList>
        )}
      </Loaded>
    </ModuleCard>
  );
}

function PendingReviewsCard({
  admin,
  resource,
  items,
}: {
  admin: boolean;
  resource: Loadable;
  items: OverviewSummary["pendingReviews"];
}) {
  const t = useTranslations("Overview");
  const shown = items.slice(0, MAX_ROWS);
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
            {items.length > MAX_ROWS && (
              <Box component="li">
                <Text size="xs" c="dimmed">
                  {t("more", { count: items.length - MAX_ROWS })}
                </Text>
              </Box>
            )}
          </AttentionList>
        )}
      </Loaded>
    </ModuleCard>
  );
}

function McpReviewsCard({
  resource,
  items,
}: {
  resource: Loadable;
  items: OverviewSummary["mcpReviews"];
}) {
  const t = useTranslations("Overview");
  const shown = items.slice(0, MAX_ROWS);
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
            {items.length > MAX_ROWS && (
              <Box component="li">
                <Text size="xs" c="dimmed">
                  {t("more", { count: items.length - MAX_ROWS })}
                </Text>
              </Box>
            )}
          </AttentionList>
        )}
      </Loaded>
    </ModuleCard>
  );
}

function OverviewWorkbench({
  user,
  resources,
  pendingAdmin,
}: {
  user: Auth.User;
  resources: OverviewResources;
  pendingAdmin?: Resource<ToolboxReview.Record[]>;
}) {
  const t = useTranslations("Overview");
  const admin = isAdmin(user);
  const summary = summarizeOverview({
    user,
    agents: resources.agents.data ?? [],
    toolboxes: resources.toolboxes.data ?? [],
    registry: resources.registry.data ?? [],
    tools: resources.tools.data ?? [],
    reviews: admin ? pendingAdmin?.data : undefined,
  });
  const pendingResource =
    admin && pendingAdmin ? pendingAdmin : resources.toolboxes;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader
          title={t("title")}
          actions={<QuickActions admin={admin} />}
        />
        <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="md">
          <CountCard
            title={t("cards.agents")}
            href="/agents"
            count={summary.counts.agents}
            resource={resources.agents}
          />
          <CountCard
            title={t("cards.toolboxes")}
            href="/toolboxes"
            count={summary.counts.toolboxes}
            resource={resources.toolboxes}
          />
          <CountCard
            title={t("cards.registry")}
            href="/registry"
            count={summary.counts.registry}
            resource={resources.registry}
          />
          <CountCard
            title={t("cards.catalog")}
            href="/catalog"
            count={summary.counts.catalog}
            resource={resources.tools}
          />
        </SimpleGrid>
        <BrokenAgentsCard
          resource={resources.agents}
          items={summary.brokenAgents}
        />
        <DraftToolboxesCard
          resource={resources.toolboxes}
          items={summary.draftToolboxes}
        />
        <PendingReviewsCard
          admin={admin}
          resource={pendingResource}
          items={summary.pendingReviews}
        />
        <McpReviewsCard resource={resources.tools} items={summary.mcpReviews} />
      </Stack>
    </PageContainer>
  );
}

function AdminOverview({
  user,
  resources,
}: {
  user: Auth.User;
  resources: OverviewResources;
}) {
  const pending = useResource(Keys.review.pending, loadPendingReviews);
  return (
    <OverviewWorkbench
      user={user}
      resources={resources}
      pendingAdmin={pending}
    />
  );
}

/** Signed-in landing workbench built from the existing list endpoints. */
export function OverviewPage() {
  const { user } = useAuth();
  const agents = useResource(Keys.agent.specs, loadAgents);
  const toolboxes = useResource(Keys.toolbox.list, loadToolboxes);
  const registry = useResource(Keys.registry.list(), loadRegistry);
  const tools = useResource(Keys.catalog.tools(), loadCatalog);
  const resources: OverviewResources = { agents, toolboxes, registry, tools };

  return isAdmin(user) ? (
    <AdminOverview user={user} resources={resources} />
  ) : (
    <OverviewWorkbench user={user} resources={resources} />
  );
}
