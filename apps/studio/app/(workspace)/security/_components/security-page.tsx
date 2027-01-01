"use client";

import { Stack, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";

import { AreaTabs } from "@/app/_components/area-tabs";
import { useAuth } from "@/app/_components/auth/auth-context";
import { ConnectedApps } from "@/app/_components/connected-apps";
import { PageContainer } from "@/app/_components/page-container";
import { MfaSettings } from "./mfa-settings";
import { PasskeySettings } from "./passkey-settings";

/** Account security: passkeys, authenticator enrollment with recovery codes, and connected apps. */
export function SecurityPage() {
  const shell = useTranslations("Shell");
  const { user } = useAuth();
  return (
    <PageContainer variant="form">
      <Stack gap="xl">
        <Stack gap="xs">
          <PageHeader title={shell("accountSettings")} />
          <AreaTabs area="account" active="/security" />
          <Text c="dimmed">
            {user.name} · {shell(`roles.${user.role}`)}
          </Text>
        </Stack>
        <PasskeySettings />
        <MfaSettings />
        <ConnectedApps />
      </Stack>
    </PageContainer>
  );
}
