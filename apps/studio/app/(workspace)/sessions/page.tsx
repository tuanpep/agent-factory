import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { SessionsPage } from "./_components/sessions-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Sessions");
  return { title: t("title") };
}

export default function Page() {
  return <SessionsPage />;
}
