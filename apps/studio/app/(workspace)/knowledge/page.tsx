import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { KnowledgePage } from "./_components/knowledge-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Knowledge");
  return { title: t("title") };
}

export default function Page() {
  return <KnowledgePage />;
}
