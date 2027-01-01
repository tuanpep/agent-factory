import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AgentMaker } from "@/modules/agent/components/agent-maker";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Maker");
  return { title: t("title") };
}

export default function Page() {
  return <AgentMaker />;
}
