"use client";

import { useTranslations } from "next-intl";

import { StatusScreen } from "@/modules/ui/components/status-screen";

export default function NotFound() {
  const t = useTranslations("Status");

  return (
    <StatusScreen code="404" title={t("notFound")} homeLabel={t("home")} />
  );
}
