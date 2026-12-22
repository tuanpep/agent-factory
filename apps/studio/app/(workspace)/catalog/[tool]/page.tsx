import type { Metadata } from "next";
import { Suspense } from "react";

import { CatalogDetailPage } from "../_components/catalog-detail";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tool: string }>;
}): Promise<Metadata> {
  const { tool } = await params;
  return { title: tool };
}

export default async function Page({
  params,
}: {
  params: Promise<{ tool: string }>;
}) {
  const { tool: name } = await params;
  return (
    <Suspense fallback={null}>
      <CatalogDetailPage key={name} name={name} />
    </Suspense>
  );
}
