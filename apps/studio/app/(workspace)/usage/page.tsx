import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { UsagePage } from "./_components/usage-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Usage");
  return { title: t("title") };
}

export default function Page() {
  return <UsagePage />;
}
