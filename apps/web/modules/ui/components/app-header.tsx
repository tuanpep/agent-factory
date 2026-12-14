"use client";

import { Anchor, Group, NativeSelect, Text } from "@mantine/core";
import { useMounted } from "@mantine/hooks";
import { useTranslations } from "next-intl";
import Link from "next/link";
import type { ReactNode } from "react";

import { localeLabels, locales } from "@/lib/i18n/config";
import { useSetLocale } from "@/lib/i18n/use-set-locale";

import classes from "./app-header.module.css";

export function AppHeader({
  leading,
  context,
  trailing,
}: {
  leading?: ReactNode;
  /** Shown after the app name, such as the current project. */
  context?: ReactNode;
  /** Controls after the language selector, such as the account menu. */
  trailing?: ReactNode;
}) {
  const t = useTranslations("App");
  const { locale, pending, failed, change } = useSetLocale();
  const mounted = useMounted();

  return (
    <>
      <Anchor href="#main-content" size="sm" className={classes["skip-link"]}>
        {t("skipToContent")}
      </Anchor>
      <Group h="100%" px="md" justify="space-between" wrap="nowrap">
        <Group gap="xs" wrap="nowrap">
          {leading}
          <Anchor component={Link} href="/" c="inherit" underline="never">
            <Text component="span" fw={600} size="md">
              {t("name")}
            </Text>
          </Anchor>
          {context}
        </Group>
        <Group gap="sm" wrap="nowrap">
          <NativeSelect
            aria-label={t("language")}
            value={locale}
            disabled={!mounted || pending}
            size="xs"
            w={110}
            data={locales.map((value) => ({
              value,
              label: localeLabels[value],
            }))}
            onChange={(event) => change(event.currentTarget.value)}
          />
          {trailing}
        </Group>
      </Group>
      {failed && (
        <Text role="alert" c="red" size="sm" px="md" pb="xs">
          {t("languageError")}
        </Text>
      )}
    </>
  );
}
