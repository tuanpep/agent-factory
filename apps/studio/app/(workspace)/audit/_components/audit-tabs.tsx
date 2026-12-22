"use client";

import { Tabs } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";

/** Switches between the toolbox-call, auth and configuration audit views. */
export function AuditTabs({
  active,
}: {
  active: "toolbox" | "auth" | "config" | "runs";
}) {
  const t = useTranslations("Audit.tabs");
  const router = useRouter();
  const paths = {
    runs: "/audit/runs",
    toolbox: "/audit",
    auth: "/audit/auth",
    config: "/audit/config",
  } as const;
  return (
    <Tabs
      value={active}
      onChange={(value) => {
        if (
          value === "toolbox" ||
          value === "auth" ||
          value === "config" ||
          value === "runs"
        )
          router.push(paths[value]);
      }}
    >
      <Tabs.List>
        <Tabs.Tab value="runs">{t("runs")}</Tabs.Tab>
        <Tabs.Tab value="toolbox">{t("toolbox")}</Tabs.Tab>
        <Tabs.Tab value="auth">{t("auth")}</Tabs.Tab>
        <Tabs.Tab value="config">{t("config")}</Tabs.Tab>
      </Tabs.List>
    </Tabs>
  );
}
