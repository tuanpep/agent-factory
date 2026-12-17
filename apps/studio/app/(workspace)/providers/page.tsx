import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AdminOnly } from "@/modules/auth/admin-only";
import { ProvidersPage } from "@/modules/providers/providers-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Providers");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <AdminOnly>
        <ProvidersPage />
      </AdminOnly>
    </Suspense>
  );
}
