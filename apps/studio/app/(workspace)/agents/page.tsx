import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AgentsListPage } from "@/modules/agents/agents-list-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agents");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AgentsListPage />
    </Suspense>
  );
}
