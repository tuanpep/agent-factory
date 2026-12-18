import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AgentNewPage } from "@/modules/agents/agent-editor-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agents");
  return { title: t("new") };
}

export default function Page() {
  return <AgentNewPage />;
}
