import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { DirectoryPage } from "./_components/directory-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Directory");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <DirectoryPage />
    </AdminOnly>
  );
}
