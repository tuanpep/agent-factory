import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { BuilderOnly } from "@/app/_components/auth/admin-only";
import { CustomConnectionPage } from "../_components/custom-connection-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Marketplace");
  return { title: t("customTitle") };
}

export default function Page() {
  return (
    <BuilderOnly>
      <CustomConnectionPage />
    </BuilderOnly>
  );
}
