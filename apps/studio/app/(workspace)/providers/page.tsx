import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { ProvidersPage } from "@/modules/providers/providers-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Providers");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <ProvidersPage />
    </AdminOnly>
  );
}
