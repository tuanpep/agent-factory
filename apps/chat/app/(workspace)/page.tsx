import { AppSettings } from "@xone/ui/components/app-settings";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { AgentConsole } from "@/modules/agent/components/agent-console";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Agent");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <AgentConsole settings={<AppSettings />} />
    </Suspense>
  );
}
