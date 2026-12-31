import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Suspense } from "react";

import { InboxPage } from "@/modules/agent/components/inbox-page";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("Inbox");
  return { title: t("title") };
}

export default function Page() {
  return (
    <Suspense>
      <InboxPage />
    </Suspense>
  );
}
