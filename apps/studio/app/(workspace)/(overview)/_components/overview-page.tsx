"use client";

import type { Auth } from "@xone/contracts/auth";

import { useAuth } from "@/app/_components/auth/auth-context";
import { isAdmin } from "@/app/_lib/roles";
import {
  useOverviewAgents,
  useOverviewCatalog,
  useOverviewRegistry,
  useOverviewToolboxes,
  usePendingReviews,
} from "../_lib/queries";
import type { OverviewResources } from "./overview-resources";
import { OverviewWorkbench } from "./overview-workbench";

function AdminOverview({
  user,
  resources,
}: {
  user: Auth.User;
  resources: OverviewResources;
}) {
  const pending = usePendingReviews();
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
  const agents = useOverviewAgents();
  const toolboxes = useOverviewToolboxes();
  const registry = useOverviewRegistry();
  const tools = useOverviewCatalog();
  const resources: OverviewResources = { agents, toolboxes, registry, tools };

  return isAdmin(user) ? (
    <AdminOverview user={user} resources={resources} />
  ) : (
    <OverviewWorkbench user={user} resources={resources} />
  );
}
