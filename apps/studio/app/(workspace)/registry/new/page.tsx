import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { LoadState } from "@/modules/components/load-state";
import { PageContainer } from "@/modules/components/page-container";
import { RegistryNewPage } from "@/modules/registry/registry-editor-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Registry");
  return { title: t("newTitle") };
}

export default function Page() {
  return (
    <Suspense
      fallback={
        <PageContainer variant="registry">
          <LoadState />
        </PageContainer>
      }
    >
      <RegistryNewPage />
    </Suspense>
  );
}
