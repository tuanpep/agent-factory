"use client";

import {
  Group,
  SegmentedControl,
  Tabs,
  Text,
  Title,
  useMantineColorScheme,
  type MantineColorScheme,
} from "@mantine/core";
import { useMediaQuery, useMounted } from "@mantine/hooks";
import { IconLanguage, IconPalette } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";

import { localeLabels, locales } from "../i18n/config";
import { useSetLocale } from "../i18n/use-set-locale";

import classes from "./settings-panel.module.css";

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
    <Group className={classes.row} justify="space-between" gap="sm">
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
      defaultValue="appearance"
      variant="pills"
      orientation={narrow ? "horizontal" : "vertical"}
      classNames={{
        root: classes.root,
        list: classes.list,
        tab: classes.tab,
        panel: classes.panel,
      }}
    >
      <Tabs.List aria-label={t("title")}>
        <Tabs.Tab
          value="appearance"
          leftSection={<IconPalette size={18} aria-hidden />}
        >
          {t("appearance.title")}
        </Tabs.Tab>
        <Tabs.Tab
          value="language"
          leftSection={<IconLanguage size={18} aria-hidden />}
        >
          {tApp("language")}
        </Tabs.Tab>
      </Tabs.List>

      <Tabs.Panel value="appearance">
        <Title order={3}>{t("appearance.title")}</Title>
        <SettingRow label={t("appearance.colorScheme")}>
          {(labelId) => (
            <SegmentedControl
              role="radiogroup"
              aria-labelledby={labelId}
              // The saved scheme is read from storage after hydration.
              disabled={!mounted}
              value={mounted ? colorScheme : "light"}
              onChange={(value) => setColorScheme(value as MantineColorScheme)}
              data={colorSchemes.map((value) => ({
                value,
                label: t(`appearance.colorSchemes.${value}`),
              }))}
            />
          )}
        </SettingRow>
      </Tabs.Panel>

      <Tabs.Panel value="language">
        <Title order={3}>{tApp("language")}</Title>
        <SettingRow label={tApp("language")}>
          {(labelId) => (
            <SegmentedControl
              role="radiogroup"
              aria-labelledby={labelId}
              disabled={language.pending}
              value={language.locale}
              onChange={language.change}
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
      </Tabs.Panel>
    </Tabs>
  );
}
