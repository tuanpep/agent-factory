import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { PortfolioPage } from "./_components/portfolio-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Portfolio");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <PortfolioPage />
    </AdminOnly>
  );
}
