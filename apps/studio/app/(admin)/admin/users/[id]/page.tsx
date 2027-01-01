import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { UserEditPage } from "../_components/user-form-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Users");
  return { title: t("editTitle") };
}

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <AdminOnly>
      <UserEditPage key={id} id={id} />
    </AdminOnly>
  );
}
