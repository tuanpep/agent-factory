"use client";

import { Alert, Anchor, Stack, Text, Title } from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { useAuth } from "./auth-context";

/** Renders admin pages only for an admin; others get a clear server-enforced refusal. */
export function AdminOnly({ children }: { children: ReactNode }) {
  const t = useTranslations("Auth");
  const { user } = useAuth();
  if (user.role === "admin") return <>{children}</>;
  return (
    <Stack gap="md" maw={520} mx="auto">
      <Alert
        color="red"
        title={
          <Title order={1} fz="inherit" lh="inherit">
            {t("adminOnly")}
          </Title>
        }
      >
        <Stack gap="xs">
          <Text size="sm">{t("adminOnlyHint")}</Text>
          <Anchor component={Link} href="/" size="sm">
            {t("backHome")}
          </Anchor>
        </Stack>
      </Alert>
    </Stack>
  );
}
