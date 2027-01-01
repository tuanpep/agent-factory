import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { RequestsPage } from "@/modules/agent/components/requests-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Requests");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <RequestsPage />
    </Suspense>
  );
}
