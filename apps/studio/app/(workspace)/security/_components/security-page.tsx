"use client";

import { Stack } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";

import { PageContainer } from "@/app/_components/page-container";
import { MfaSettings } from "./mfa-settings";
import { PasskeySettings } from "./passkey-settings";

/** Account security: authenticator enrollment, one-time recovery codes and passkeys. */
export function SecurityPage() {
  const t = useTranslations("Security");
  return (
    <PageContainer variant="form">
      <Stack gap="xl">
        <PageHeader title={t("title")} />
        <MfaSettings />
        <PasskeySettings />
      </Stack>
    </PageContainer>
  );
}
