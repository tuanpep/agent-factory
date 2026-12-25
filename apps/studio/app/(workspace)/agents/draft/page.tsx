import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AgentDraftPage } from "../_components/agent-draft-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agents");
  return { title: t("suggest.title") };
}

export default function Page() {
  return <AgentDraftPage />;
}
