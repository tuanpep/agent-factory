import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { CatalogPage } from "@/modules/catalog/catalog-page";
import { LoadState } from "@/modules/components/load-state";
import { PageContainer } from "@/modules/components/page-container";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Catalog");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <PageContainer variant="full">
          <LoadState />
        </PageContainer>
      }
    >
      <CatalogPage />
    </Suspense>
  );
}
