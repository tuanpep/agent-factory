"use client";

import { Button } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useEffect } from "react";

import { StatusScreen } from "./status-screen";

export function RouteError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const t = useTranslations("Status");

  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <StatusScreen
      title={t("error")}
      homeLabel={t("home")}
      action={<Button onClick={() => retry()}>{t("retry")}</Button>}
    />
  );
}
