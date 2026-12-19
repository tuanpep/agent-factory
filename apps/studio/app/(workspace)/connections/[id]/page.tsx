import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ConnectionEditPage } from "../_components/connection-form-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Connections");
  return { title: t("edit.title") };
}

export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ConnectionEditPage key={id} id={id} />;
}
