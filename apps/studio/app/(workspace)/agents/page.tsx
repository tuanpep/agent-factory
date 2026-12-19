import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PageSkeleton } from "@/app/_components/page-skeleton";

import { AgentsListPage } from "./_components/agents-list-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agents");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton rows={4} />}>
      <AgentsListPage />
    </Suspense>
  );
}
