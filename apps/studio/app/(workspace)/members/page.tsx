import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { MembersPage } from "./_components/members-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Members");
  return { title: t("title") };
}

export default function Page() {
  return <MembersPage />;
}
