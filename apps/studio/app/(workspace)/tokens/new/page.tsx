import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { TokenCreatePage } from "../_components/token-form-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Tokens");
  return { title: t("create.title") };
}

export default function Page() {
  return <TokenCreatePage />;
}
