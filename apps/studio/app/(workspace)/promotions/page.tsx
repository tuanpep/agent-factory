import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PromotionList } from "./_components/promotion-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Promotions");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <PromotionList />
    </Suspense>
  );
}
