import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { MarketplacePage } from "./_components/marketplace-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Marketplace");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <MarketplacePage />
    </Suspense>
  );
}
