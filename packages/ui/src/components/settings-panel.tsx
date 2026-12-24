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
import { useMounted } from "@mantine/hooks";
import { IconAdjustments, IconUser } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState, type ReactNode } from "react";

import { localeLabels, locales } from "../i18n/config";
import { useSetLocale } from "../i18n/use-set-locale";
import {
  ProviderIcon,
  providerLabel,
  type ProviderType,
} from "./provider-icon";

const colorSchemes = ["light", "dark", "auto"] as const;

export type LinkedIdentity = {
  provider: string;
  name: string;
  subject: string;
};

export type ConnectableProvider = {
  id: string;
  name: string;
  type?: ProviderType;
};

/** How connecting a provider ended, as the site read it from the address it returned to. */
export type LinkResult =
  | { linked: true }
  | {
      linked: false;
      error:
        | "cancelled"
        | "expired"
        | "refused"
        | "link_required"
        | "already_linked"
        | "unavailable"
        | "failed";
    };

/** Callbacks the site supplies so this shared panel never calls the API itself. */
export type AccountSettingsSource = {
  load: () => Promise<LinkedIdentity[]>;
  unlink: (provider: string, subject: string) => Promise<void>;
  providers: () => Promise<ConnectableProvider[]>;
  /** Leaves the page for the provider's sign-in. */
  connect: (provider: string) => Promise<void>;
};

const identityKey = (identity: LinkedIdentity) =>
  `${identity.provider}\u0000${identity.subject}`;

function AccountSection({
  account,
  result,
}: {
  account: AccountSettingsSource;
  result?: LinkResult;
}) {
  const t = useTranslations("PersonalSettings.account");
  const [identities, setIdentities] = useState<LinkedIdentity[]>();
  const [providers, setProviders] = useState<ConnectableProvider[]>([]);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const { load, unlink, connect, providers: listProviders } = account;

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

  useEffect(() => {
    let live = true;
    // Without the list there is nothing to connect; the linked methods above still work.
    listProviders().then(
      (list) => {
        if (live) setProviders(list);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [listProviders, attempt]);

  /** Changing sign-in methods needs a recent sign-in, which an account without a password gets by signing in again. */
  const actionError = (cause: unknown) =>
    (cause as { status?: number } | undefined)?.status === 401
      ? t("reauth")
      : cause instanceof Error
        ? cause.message
        : String(cause);

  function connectOne(provider: ConnectableProvider) {
    setPending(provider.id);
    setError(undefined);
    connect(provider.id).catch((cause: unknown) => {
      setError(actionError(cause));
      setPending(undefined);
    });
  }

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
        setError(actionError(cause));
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

  const unconnected = identities
    ? providers.filter(
        (provider) =>
          !identities.some((identity) => identity.provider === provider.id),
      )
    : [];

  return (
    <Stack gap="sm">
      {result?.linked && (
        <Alert color="green" role="status">
          {t("linked")}
        </Alert>
      )}
      {result && !result.linked && (
        <Alert color="red" role="alert">
          {t(`errors.${result.error}`)}
        </Alert>
      )}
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
      {identities?.map((identity) => {
        // The same name and mark as before it was connected; a removed provider keeps the stored name.
        const provider = providers.find(
          (item) => item.id === identity.provider,
        );
        const name = provider ? providerLabel(provider) : identity.name;
        return (
          <Group key={identityKey(identity)} justify="space-between" gap="md">
            <Group gap="xs">
              <ProviderIcon type={provider?.type} />
              <Text size="sm">{name}</Text>
            </Group>
            <Button
              variant="default"
              size="xs"
              loading={pending === identityKey(identity)}
              disabled={pending !== undefined}
              aria-label={t("unlinkLabel", { name })}
              onClick={() => unlinkOne(identity)}
            >
              {t("unlink")}
            </Button>
          </Group>
        );
      })}
      {unconnected.map((provider) => (
        <Group key={provider.id} justify="space-between" gap="md">
          <Group gap="xs">
            <ProviderIcon type={provider.type} />
            <Text size="sm">{providerLabel(provider)}</Text>
          </Group>
          <Button
            variant="default"
            size="xs"
            loading={pending === provider.id}
            disabled={pending !== undefined}
            aria-label={t("connectLabel", { name: providerLabel(provider) })}
            onClick={() => connectOne(provider)}
          >
            {t("connect")}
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

/** The settings dialog body: sections as header tabs, one shown at a time. */
export function SettingsPanel({
  account,
  linkResult,
}: {
  account?: AccountSettingsSource;
  /** Set on return from connecting a provider: opens on Account and says how it went. */
  linkResult?: LinkResult;
} = {}) {
  const t = useTranslations("PersonalSettings");
  const tApp = useTranslations("App");
  const mounted = useMounted();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const language = useSetLocale();

  return (
    <Tabs
      defaultValue={account && linkResult ? "account" : "general"}
      mih={384}
    >
      <Tabs.List aria-label={t("title")}>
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

      <Tabs.Panel value="general" miw={0} pt="md">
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
        <Tabs.Panel value="account" miw={0} pt="md">
          <Title order={3}>{t("account.title")}</Title>
          <Stack mt="sm">
            <AccountSection account={account} result={linkResult} />
          </Stack>
        </Tabs.Panel>
      )}
    </Tabs>
  );
}
