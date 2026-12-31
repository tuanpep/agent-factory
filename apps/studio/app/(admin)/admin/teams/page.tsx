import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { TeamsPage } from "./_components/teams-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Teams");
  return { title: t("title") };
}

export default function Page() {
  return <TeamsPage />;
}
