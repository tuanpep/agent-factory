import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AgentList } from "@/modules/agents/agent-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agents");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <AgentList />
    </Suspense>
  );
}
