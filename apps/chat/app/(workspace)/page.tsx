import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AgentConsole } from "@/modules/agent/components/agent-console";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agent");
  return { title: t("title") };
}

export default function Page() {
  return <AgentConsole />;
}
