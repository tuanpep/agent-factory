"use client";

import { SimpleGrid, Stack } from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import type { ToolboxReview } from "@xone/contracts/toolbox-review";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";

import { PageContainer } from "@/app/_components/page-container";
import { isAdmin } from "@/app/_lib/roles";
import { summarizeOverview } from "../_lib/summary";
import { BrokenAgentsCard } from "./broken-agents-card";
import { CountCard } from "./count-card";
import { DraftToolboxesCard } from "./draft-toolboxes-card";
import { McpReviewsCard } from "./mcp-reviews-card";
import type { OverviewResources, Resource } from "./overview-resources";
import { PendingReviewsCard } from "./pending-reviews-card";
import { QuickActions } from "./quick-actions";

export function OverviewWorkbench({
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
        <SimpleGrid cols={{ base: 1, xs: 2, md: 4 }} spacing="lg">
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
          userID={user.id}
        />
        <McpReviewsCard resource={resources.tools} items={summary.mcpReviews} />
      </Stack>
    </PageContainer>
  );
}
