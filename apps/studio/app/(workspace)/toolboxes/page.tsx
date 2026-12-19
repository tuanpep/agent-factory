import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PageSkeleton } from "@/app/_components/page-skeleton";

import { ToolboxList } from "./_components/toolbox-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Toolboxes");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense fallback={<PageSkeleton rows={4} />}>
      <ToolboxList />
    </Suspense>
  );
}
