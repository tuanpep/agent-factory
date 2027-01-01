import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { RegistryPage } from "./_components/registry-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AgentRegistry");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <RegistryPage />
    </AdminOnly>
  );
}
