import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { RegistryList } from "@/modules/registry/registry-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Registry");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <RegistryList />
    </Suspense>
  );
}
