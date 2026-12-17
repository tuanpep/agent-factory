import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AgentConsole } from "@/modules/agent/components/agent-console";
import { WorkspaceSkeleton } from "@/modules/agent/components/workspace-skeleton";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agent");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense fallback={<WorkspaceSkeleton />}>
      <AgentConsole />
    </Suspense>
  );
}
