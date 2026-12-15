"use client";

import { useTranslations } from "next-intl";

import { StatusScreen } from "./status-screen";

export function NotFound() {
  const t = useTranslations("Status");

  return (
    <StatusScreen code="404" title={t("notFound")} homeLabel={t("home")} />
  );
}
