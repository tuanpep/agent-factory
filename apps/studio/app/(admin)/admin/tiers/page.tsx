import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { TiersPage } from "./_components/tiers-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tiers");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <TiersPage />
    </AdminOnly>
  );
}
