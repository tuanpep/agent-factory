import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { BuilderOnly } from "@/app/_components/auth/admin-only";
import { ToolboxPage } from "../_components/toolbox-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Toolboxes");
  return { title: t("newTitle") };
}

export default function Page() {
  return (
    <Suspense>
      <BuilderOnly>
        <ToolboxPage />
      </BuilderOnly>
    </Suspense>
  );
}
