import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { SecretFormPage } from "../_components/secret-form-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Secrets");
  return { title: t("form.title") };
}

export default function Page() {
  return (
    <Suspense fallback={null}>
      <SecretFormPage />
    </Suspense>
  );
}
