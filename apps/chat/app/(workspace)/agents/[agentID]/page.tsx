import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AgentMaker } from "@/modules/agent/components/agent-maker";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Maker");
  return { title: t("editTitle") };
}

export default function Page({
  params,
}: {
  params: Promise<{ agentID: string }>;
}) {
  return (
    <Suspense>
      {params.then(({ agentID }) => (
        <AgentMaker agentID={agentID} />
      ))}
    </Suspense>
  );
}
