"use client";

import { Alert, Button, Center, Loader, Stack } from "@mantine/core";
import { useTranslations } from "next-intl";

/** Shown until a page has its data. Pass `onRetry` so failures are recoverable. */
export function LoadState({
  error,
  onRetry,
}: {
  error?: string;
  onRetry?: () => void;
}) {
  const t = useTranslations("Common");
  return error ? (
    <Alert color="red" title={t("loadFailed")}>
      <Stack gap="sm">
        <span>{error}</span>
        {onRetry && (
          <Button variant="default" size="xs" w="fit-content" onClick={onRetry}>
            {t("retry")}
          </Button>
        )}
      </Stack>
    </Alert>
  ) : (
    <Center mih="30vh">
      <Loader aria-label={t("loading")} />
    </Center>
  );
}
