"use client";

import {
  Group,
  SegmentedControl,
  Stack,
  Switch,
  Tabs,
  Text,
  Title,
  useMantineColorScheme,
  type MantineColorScheme,
} from "@mantine/core";
import { useMediaQuery, useMounted } from "@mantine/hooks";
import { IconLanguage, IconPalette } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import {
  useId,
  useOptimistic,
  useState,
  useTransition,
  type ReactNode,
} from "react";

import { setDensity, setMotion } from "@/lib/appearance/actions";
import {
  densities,
  type Appearance,
  type Density,
} from "@/lib/appearance/config";
import { localeLabels, locales } from "@/lib/i18n/config";
import { useSetLocale } from "@/lib/i18n/use-set-locale";

import classes from "./settings-panel.module.css";

const colorSchemes = ["light", "dark", "auto"] as const;

/** Saves a cookie-backed setting and shows the new value straight away. */
function useSavedSetting<T>(saved: T, save: (value: T) => Promise<void>) {
  const [value, setOptimistic] = useOptimistic(saved);
  const [pending, startTransition] = useTransition();
  const [failed, setFailed] = useState(false);

  const change = (next: T) => {
    setFailed(false);
    startTransition(async () => {
      setOptimistic(next);
      try {
        await save(next);
      } catch {
        setFailed(true);
      }
    });
  };

  return { value, pending, failed, change };
}

/** One setting: its name on the left and its control on the right. */
function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (ids: { labelId: string; hintId?: string }) => ReactNode;
}) {
  const labelId = useId();
  const hintId = useId();
  return (
    <Group className={classes.row} justify="space-between" gap="sm">
      <div>
        <Text id={labelId} size="sm" fw={500}>
          {label}
        </Text>
        {hint && (
          <Text id={hintId} size="xs" c="dimmed">
            {hint}
          </Text>
        )}
      </div>
      {children({ labelId, hintId: hint ? hintId : undefined })}
    </Group>
  );
}

/** The settings dialog body: sections listed in a sidebar, one shown at a time. */
export function SettingsPanel({ density, motion }: Appearance) {
  const t = useTranslations("PersonalSettings");
  const tApp = useTranslations("App");
  const mounted = useMounted();
  const narrow = useMediaQuery("(max-width: 36em)");
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const language = useSetLocale();
  const densitySetting = useSavedSetting<Density>(density, setDensity);
  const reduceMotion = useSavedSetting(motion === "reduce", (reduce) =>
    setMotion(reduce ? "reduce" : "system"),
  );
  const saveFailed = densitySetting.failed || reduceMotion.failed;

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
        <Stack gap={0}>
          <SettingRow label={t("appearance.colorScheme")}>
            {({ labelId }) => (
              <SegmentedControl
                role="radiogroup"
                aria-labelledby={labelId}
                // The saved scheme is read from storage after hydration.
                disabled={!mounted}
                value={mounted ? colorScheme : "light"}
                onChange={(value) =>
                  setColorScheme(value as MantineColorScheme)
                }
                data={colorSchemes.map((value) => ({
                  value,
                  label: t(`appearance.colorSchemes.${value}`),
                }))}
              />
            )}
          </SettingRow>

          <SettingRow label={t("appearance.density")}>
            {({ labelId }) => (
              <SegmentedControl
                role="radiogroup"
                aria-labelledby={labelId}
                value={densitySetting.value}
                onChange={(value) =>
                  densitySetting.change(
                    densities.find((item) => item === value) ?? density,
                  )
                }
                data={densities.map((value) => ({
                  value,
                  label: t(`appearance.densities.${value}`),
                }))}
              />
            )}
          </SettingRow>

          <SettingRow
            label={t("appearance.reduceMotion")}
            hint={t("appearance.reduceMotionHint")}
          >
            {({ labelId, hintId }) => (
              <Switch
                aria-labelledby={labelId}
                aria-describedby={hintId}
                checked={reduceMotion.value}
                onChange={(event) =>
                  reduceMotion.change(event.currentTarget.checked)
                }
              />
            )}
          </SettingRow>
        </Stack>
        {saveFailed && (
          <Text role="alert" c="red" size="sm">
            {t("appearance.saveError")}
          </Text>
        )}
      </Tabs.Panel>

      <Tabs.Panel value="language">
        <Title order={3}>{tApp("language")}</Title>
        <SettingRow label={tApp("language")}>
          {({ labelId }) => (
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
