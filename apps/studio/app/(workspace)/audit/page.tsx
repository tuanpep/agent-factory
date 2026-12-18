import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuditPage } from "@/modules/audit/audit-page";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Audit");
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
      <AdminOnly>
        <AuditPage />
      </AdminOnly>
    </Suspense>
  );
}
