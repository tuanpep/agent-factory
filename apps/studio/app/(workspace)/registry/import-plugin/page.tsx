import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PluginImportPage } from "../_components/plugin-import";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Registry.plugin");
  return { title: t("title") };
}

export default function Page() {
  return <PluginImportPage />;
}
