"use client";

import {
  Alert,
  Button,
  Center,
  Divider,
  Group,
  Loader,
  Select,
  Stack,
  Tabs,
  Text,
  Title,
  useMantineColorScheme,
  type MantineColorScheme,
} from "@mantine/core";
import { useMediaQuery, useMounted } from "@mantine/hooks";
import { IconAdjustments, IconUser } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState, type ReactNode } from "react";

import { localeLabels, locales } from "../i18n/config";
import { useSetLocale } from "../i18n/use-set-locale";

const colorSchemes = ["light", "dark", "auto"] as const;

export type LinkedIdentity = {
  provider: string;
  name: string;
  subject: string;
};

/** Callbacks the site supplies so this shared panel never calls the API itself. */
export type AccountSettingsSource = {
  load: () => Promise<LinkedIdentity[]>;
  unlink: (provider: string, subject: string) => Promise<void>;
};

const identityKey = (identity: LinkedIdentity) =>
  `${identity.provider}\u0000${identity.subject}`;

function AccountSection({ account }: { account: AccountSettingsSource }) {
  const t = useTranslations("PersonalSettings.account");
  const [identities, setIdentities] = useState<LinkedIdentity[]>();
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const { load, unlink } = account;

  useEffect(() => {
    let live = true;
    load().then(
      (list) => {
        if (live) setIdentities(list);
      },
      (cause: unknown) => {
        if (live)
          setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      live = false;
    };
  }, [load, attempt]);

  function retry() {
    setError(undefined);
    setIdentities(undefined);
    setAttempt((value) => value + 1);
  }

  function unlinkOne(identity: LinkedIdentity) {
    const key = identityKey(identity);
    setPending(key);
    setError(undefined);
    unlink(identity.provider, identity.subject).then(
      () => {
        setIdentities((list) =>
          list?.filter((item) => identityKey(item) !== key),
        );
        setPending(undefined);
      },
      (cause: unknown) => {
        setError(cause instanceof Error ? cause.message : String(cause));
        setPending(undefined);
      },
    );
  }

  if (identities === undefined && !error)
    return (
      <Center mih={120}>
        <Loader aria-label={t("loading")} />
      </Center>
    );

  return (
    <Stack gap="sm">
      {error && (
        <Alert color="red" role="alert">
          <Stack gap="xs">
            <Text size="sm">{error}</Text>
            <Button variant="default" size="xs" w="fit-content" onClick={retry}>
              {t("retry")}
            </Button>
          </Stack>
        </Alert>
      )}
      {identities?.length === 0 && (
        <Text size="sm" c="dimmed">
          {t("empty")}
        </Text>
      )}
      {identities?.map((identity) => (
        <Group key={identityKey(identity)} justify="space-between" gap="md">
          <Text size="sm">{identity.name}</Text>
          <Button
            variant="default"
            size="xs"
            loading={pending === identityKey(identity)}
            disabled={pending !== undefined}
            aria-label={t("unlinkLabel", { name: identity.name })}
            onClick={() => unlinkOne(identity)}
          >
            {t("unlink")}
          </Button>
        </Group>
      ))}
    </Stack>
  );
}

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
export function SettingsPanel({
  account,
}: {
  account?: AccountSettingsSource;
} = {}) {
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
        {account && (
          <Tabs.Tab
            value="account"
            leftSection={<IconUser size={18} aria-hidden />}
          >
            {t("account.title")}
          </Tabs.Tab>
        )}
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
      {account && (
        <Tabs.Panel
          value="account"
          miw={0}
          ps={narrow ? 0 : "xl"}
          pt={narrow ? "md" : 0}
        >
          <Title order={3}>{t("account.title")}</Title>
          <Stack mt="sm">
            <AccountSection account={account} />
          </Stack>
        </Tabs.Panel>
      )}
    </Tabs>
  );
}
