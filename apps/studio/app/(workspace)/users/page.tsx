import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { UsersPage } from "@/modules/users/users-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Users");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <UsersPage />
    </AdminOnly>
  );
}
