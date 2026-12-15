"use client";

import { Alert, Center, Loader } from "@mantine/core";
import { useTranslations } from "next-intl";

/** Shown until a page has its data. */
export function LoadState({ error }: { error?: string }) {
  const t = useTranslations("Common");
  return error ? (
    <Alert color="red" title={t("loadFailed")}>
      {error}
    </Alert>
  ) : (
    <Center mih="30vh">
      <Loader aria-label={t("loading")} />
    </Center>
  );
}
