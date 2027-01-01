import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AgentTemplatesPage } from "../_components/agent-templates";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agents.templates");
  return { title: t("title") };
}

export default function Page() {
  return <AgentTemplatesPage />;
}
