"use client";

import {
  Divider,
  Group,
  Select,
  Stack,
  Tabs,
  Text,
  Title,
  useMantineColorScheme,
  type MantineColorScheme,
} from "@mantine/core";
import { useMediaQuery, useMounted } from "@mantine/hooks";
import { IconAdjustments } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { localeLabels, locales } from "../i18n/config";
import { useSetLocale } from "../i18n/use-set-locale";

const colorSchemes = ["light", "dark", "auto"] as const;

/** One setting: its name on the left and its control on the right. */
function SettingRow({
  label,
  children,
}: {
  label: string;
  children: (labelId: string) => ReactNode;
}) {
  const labelId = useId();
  return (
    <Group py="lg" justify="space-between" gap="md">
      <Text id={labelId} size="sm" fw={500}>
        {label}
      </Text>
      {children(labelId)}
    </Group>
  );
}

/** The settings dialog body: sections listed in a sidebar, one shown at a time. */
export function SettingsPanel() {
  const t = useTranslations("PersonalSettings");
  const tApp = useTranslations("App");
  const mounted = useMounted();
  const narrow = useMediaQuery("(max-width: 36em)");
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const language = useSetLocale();

  return (
    <Tabs
      defaultValue="general"
      variant="pills"
      orientation={narrow ? "horizontal" : "vertical"}
      mih={384}
    >
      <Tabs.List
        aria-label={t("title")}
        w={narrow ? undefined : 200}
        pe={narrow ? 0 : "lg"}
      >
        <Tabs.Tab
          value="general"
          leftSection={<IconAdjustments size={18} aria-hidden />}
        >
          {t("general.title")}
        </Tabs.Tab>
      </Tabs.List>

      <Tabs.Panel
        value="general"
        miw={0}
        ps={narrow ? 0 : "xl"}
        pt={narrow ? "md" : 0}
      >
        <Title order={3}>{t("general.title")}</Title>
        <Stack gap={0} mt="sm">
          <SettingRow label={t("appearance.title")}>
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                w={220}
                allowDeselect={false}
                // The saved scheme is read from storage after hydration.
                disabled={!mounted}
                value={mounted ? colorScheme : "light"}
                onChange={(value) => {
                  if (value) setColorScheme(value as MantineColorScheme);
                }}
                data={colorSchemes.map((value) => ({
                  value,
                  label: t(`appearance.colorSchemes.${value}`),
                }))}
              />
            )}
          </SettingRow>
          <Divider />
          <SettingRow label={tApp("language")}>
            {(labelId) => (
              <Select
                aria-labelledby={labelId}
                w={220}
                allowDeselect={false}
                disabled={language.pending}
                value={language.locale}
                onChange={(value) => {
                  if (value) language.change(value);
                }}
                data={locales.map((value) => ({
                  value,
                  label: localeLabels[value],
                }))}
              />
            )}
          </SettingRow>
          {language.failed && (
            <Text role="alert" c="red" size="sm">
              {tApp("languageError")}
            </Text>
          )}
        </Stack>
      </Tabs.Panel>
    </Tabs>
  );
}
