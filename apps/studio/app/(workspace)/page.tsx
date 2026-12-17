import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { OverviewPage } from "@/modules/overview/overview-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Overview");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <OverviewPage />
    </Suspense>
  );
}
