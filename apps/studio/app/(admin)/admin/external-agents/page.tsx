import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { InventoryPage } from "./_components/inventory-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Inventory");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <InventoryPage />
    </AdminOnly>
  );
}
