import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PromotionWorkbench } from "../_components/promotion-workbench";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Promotions");
  return { title: t("title") };
}

export default async function Page({
  params,
}: {
  params: Promise<{ promotionID: string }>;
}) {
  const { promotionID } = await params;
  return (
    <Suspense fallback={null}>
      <PromotionWorkbench promotionID={promotionID} />
    </Suspense>
  );
}
