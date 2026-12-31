import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { CeilingPage } from "./_components/ceiling-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Ceiling");
  return { title: t("title") };
}

export default function Page() {
  return <CeilingPage />;
}
