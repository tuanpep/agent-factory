import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PluginExportPage } from "../_components/plugin-export";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Registry.pluginExport");
  return { title: t("title") };
}

export default function Page() {
  return <PluginExportPage />;
}
