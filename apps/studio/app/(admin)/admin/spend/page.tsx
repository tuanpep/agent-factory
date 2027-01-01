import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { SpendPage } from "./_components/spend-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Spend");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <SpendPage />
    </AdminOnly>
  );
}
