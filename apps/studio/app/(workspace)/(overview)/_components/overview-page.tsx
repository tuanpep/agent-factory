"use client";

import type { Auth } from "@xone/contracts/auth";

import { useAuth } from "@/app/_components/auth/auth-context";
import { client } from "@/app/_lib/client";
import { isAdmin } from "@/app/_lib/roles";
import { Keys } from "@/app/_lib/keys";
import { useResource } from "@/app/_lib/use-request";
import type { OverviewResources } from "./overview-resources";
import { OverviewWorkbench } from "./overview-workbench";

const loadAgents = () => client.agent.specs();
const loadToolboxes = () => client.toolbox.list();
const loadRegistry = () => client.registry.list();
const loadCatalog = () => client.catalog.tools();
const loadPendingReviews = () => client.review.queue({ state: "pending" });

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
