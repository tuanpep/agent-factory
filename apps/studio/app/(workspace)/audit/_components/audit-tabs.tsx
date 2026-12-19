"use client";

import { Tabs } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";

/** Switches between the toolbox-call and auth audit views. */
export function AuditTabs({ active }: { active: "toolbox" | "auth" }) {
  const t = useTranslations("Audit.tabs");
  const router = useRouter();
  return (
    <Tabs
      value={active}
      onChange={(value) => {
        if (value) router.push(value === "auth" ? "/audit/auth" : "/audit");
      }}
    >
      <Tabs.List>
        <Tabs.Tab value="toolbox">{t("toolbox")}</Tabs.Tab>
        <Tabs.Tab value="auth">{t("auth")}</Tabs.Tab>
      </Tabs.List>
    </Tabs>
  );
}
