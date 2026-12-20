import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ConnectionCreatePage } from "../_components/connection-form-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Connections");
  return { title: t("create.title") };
}

export default function Page() {
  return <ConnectionCreatePage />;
}
