import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { AuditStreamPage } from "../_components/audit-stream-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("AuditStream");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <AuditStreamPage />
    </AdminOnly>
  );
}
