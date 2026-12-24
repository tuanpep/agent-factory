import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { ModelProfilesPage } from "../_components/model-profiles-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Shell.tabs");
  return { title: t("modelProfiles") };
}

export default function Page() {
  return (
    <AdminOnly>
      <ModelProfilesPage />
    </AdminOnly>
  );
}
