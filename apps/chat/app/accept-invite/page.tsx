import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PasswordLinkPage } from "@/modules/auth/password-link-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Auth");
  return { title: t("acceptInviteTitle") };
}

export default function Page() {
  return (
    <Suspense>
      <PasswordLinkPage kind="invite" />
    </Suspense>
  );
}
