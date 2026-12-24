"use client";

import { Button, Group, Stack, Text } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { useAuth } from "@/app/_components/auth/auth-context";
import { PageContainer } from "@/app/_components/page-container";
import { MfaSettings } from "./mfa-settings";
import { PasskeySettings } from "./passkey-settings";

/** Account security: authenticator enrollment, one-time recovery codes and passkeys. */
export function SecurityPage() {
  const t = useTranslations("Security");
  const shell = useTranslations("Shell");
  const nav = useTranslations("Shell.nav");
  const { user } = useAuth();
  return (
    <PageContainer variant="form">
      <Stack gap="xl">
        <Stack gap="xs">
          <PageHeader title={shell("accountSettings")} />
          <Text c="dimmed">
            {user.name} · {shell(`roles.${user.role}`)}
          </Text>
        </Stack>
        <Group
          component="nav"
          aria-label={shell("accountSettings")}
          gap="xs"
          className="studio-segments"
        >
          <Button
            component={Link}
            href="/security"
            aria-current="page"
            className="studio-touch"
          >
            {t("title")}
          </Button>
          {(["tokens", "sessions", "connections", "secrets"] as const).map(
            (key) => (
              <Button
                key={key}
                component={Link}
                href={`/${key}`}
                variant="subtle"
                className="studio-touch"
              >
                {nav(key)}
              </Button>
            ),
          )}
        </Group>
        <PasskeySettings />
        <MfaSettings />
      </Stack>
    </PageContainer>
  );
}
