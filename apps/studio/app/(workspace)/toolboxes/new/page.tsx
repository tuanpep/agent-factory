import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { ToolboxPage } from "@/modules/toolboxes/toolbox-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Toolboxes");
  return { title: t("newTitle") };
}

export default function Page() {
  return (
    <Suspense>
      <ToolboxPage />
    </Suspense>
  );
}
