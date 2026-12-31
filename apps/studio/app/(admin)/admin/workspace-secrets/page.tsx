import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { WorkspaceSecretsPage } from "./_components/workspace-secrets-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("WorkspaceSecrets");
  return { title: t("title") };
}

export default function Page() {
  return <WorkspaceSecretsPage />;
}
