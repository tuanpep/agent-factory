import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AgentDirectoryPage } from "@/modules/agent/components/agent-directory";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Directory");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <AgentDirectoryPage />
    </Suspense>
  );
}
