import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AdminOnly } from "@/modules/auth/admin-only";
import { LoadState } from "@/modules/components/load-state";
import { PageContainer } from "@/modules/components/page-container";
import { ReviewQueue } from "@/modules/reviews/review-queue";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Reviews");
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
        <ReviewQueue />
      </AdminOnly>
    </Suspense>
  );
}
