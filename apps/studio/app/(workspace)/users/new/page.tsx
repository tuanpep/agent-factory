import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { UserCreatePage } from "../_components/user-form-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Users");
  return { title: t("create.title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <UserCreatePage />
    </AdminOnly>
  );
}
