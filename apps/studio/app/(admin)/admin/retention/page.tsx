import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { RetentionPage } from "./_components/retention-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Retention");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <RetentionPage />
    </AdminOnly>
  );
}
