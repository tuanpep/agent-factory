import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AdminOnly } from "@/app/_components/auth/admin-only";
import { LoadState } from "@/app/_components/load-state";
import { RunsPage } from "../_components/runs-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Audit.runs");
  return { title: t("title") };
}

export default function Page() {
  return (
    <AdminOnly>
      <Suspense fallback={<LoadState />}>
        <RunsPage />
      </Suspense>
    </AdminOnly>
  );
}
