import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ConsentPage } from "./_components/consent-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Consent");
  return { title: t("title") };
}

/** The OAuth authorization endpoint for MCP clients. It is outside the workspace shell on purpose. */
export default function Page() {
  return <ConsentPage />;
}
