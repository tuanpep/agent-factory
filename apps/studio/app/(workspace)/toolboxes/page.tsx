import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { ToolboxList } from "@/modules/toolboxes/toolbox-list";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Toolboxes");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <ToolboxList />
    </Suspense>
  );
}
