import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { SecretsPage } from "@/modules/secrets/secrets-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Secrets");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <SecretsPage />
    </Suspense>
  );
}
