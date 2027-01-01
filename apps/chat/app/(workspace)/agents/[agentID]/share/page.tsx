import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { ShareAgent } from "@/modules/agent/components/share-agent";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Share");
  return { title: t("title") };
}

export default function Page({
  params,
}: {
  params: Promise<{ agentID: string }>;
}) {
  return (
    <Suspense>
      {params.then(({ agentID }) => (
        <ShareAgent agentID={agentID} />
      ))}
    </Suspense>
  );
}
