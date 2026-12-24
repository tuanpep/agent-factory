import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { GuardrailsPage } from "../_components/guardrails-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Shell.tabs");
  return { title: t("guardrails") };
}

export default function Page() {
  return (
    <AdminOnly>
      <GuardrailsPage />
    </AdminOnly>
  );
}
