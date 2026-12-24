import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ConnectionsPage } from "./_components/connections-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Connections");
  return { title: t("title") };
}

export default function Page() {
  return <ConnectionsPage />;
}
