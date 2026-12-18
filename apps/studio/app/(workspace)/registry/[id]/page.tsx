import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { LoadState } from "@/modules/components/load-state";
import { PageContainer } from "@/modules/components/page-container";
import { RegistryEditPage } from "@/modules/registry/registry-editor-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Registry");
  return { title: t("editTitle") };
}

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense
      fallback={
        <PageContainer variant="registry">
          <LoadState />
        </PageContainer>
      }
    >
      <RegistryEditPage key={id} id={id} />
    </Suspense>
  );
}
