import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { PageSkeleton } from "@/app/_components/page-skeleton";

import { ToolboxPage } from "../_components/toolbox-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Toolboxes");
  return { title: t("editTitle") };
}

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <Suspense fallback={<PageSkeleton variant="toolbox" />}>
      <ToolboxPage key={id} id={id} />
    </Suspense>
  );
}
