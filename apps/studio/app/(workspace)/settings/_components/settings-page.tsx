"use client";

import {
  ActionIcon,
  Alert,
  Button,
  Code,
  CopyButton,
  Group,
  Menu,
  Paper,
  PasswordInput,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Tooltip,
} from "@mantine/core";
import type { Settings } from "@xone/contracts/settings";
import {
  IconCheck,
  IconChevronDown,
  IconCopy,
  IconPlus,
  IconTrash,
} from "@tabler/icons-react";
import { ProviderIcon } from "@xone/ui/components/provider-icon";
import { useTranslations } from "next-intl";
import { useState, type FormEvent, type RefObject } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import {
  PlatformSettingsPage,
  SettingsFailure,
  SettingsSubmit,
  type SettingsSave,
} from "@/app/_components/platform-settings";
import { client } from "@/app/_lib/client";
import { issueAt } from "@/app/_lib/issues";
import { invalidate, useResource } from "@/app/_lib/use-request";
import { hasPermissiveWildcard } from "../_lib/permission-rules";
import {
  blankProvider,
  draftOf,
  registrationRisks,
  validateSsoSettings,
  type SsoProviderDraft,
} from "../_lib/sso-settings";

const PROVIDER_TYPES = ["google", "github", "oidc"] as const;

const listSecrets = () => client.secret.list();

/** What to register at the provider. It is this site's address: the server builds the callback from the Origin. */
function CallbackUrl() {
  const t = useTranslations("Settings.sso.callback");
  const url = `${window.location.origin}/api/auth/sso/callback`;
  return (
    <Stack gap={4}>
      <Text size="sm" fw={500}>
        {t("label")}
      </Text>
      <Group gap="xs" wrap="nowrap">
        <Code style={{ overflowWrap: "anywhere" }}>{url}</Code>
        <CopyButton value={url}>
          {({ copied, copy }) => (
            <Tooltip label={copied ? t("copied") : t("copy")}>
              <ActionIcon
                variant="default"
                aria-label={copied ? t("copied") : t("copy")}
                onClick={copy}
              >
                {copied ? (
                  <IconCheck size={16} aria-hidden />
                ) : (
                  <IconCopy size={16} aria-hidden />
                )}
              </ActionIcon>
            </Tooltip>
          )}
        </CopyButton>
      </Group>
      <Text size="xs" c="dimmed">
        {t("hint")}
      </Text>
    </Stack>
  );
}

function RegistrationWarning({ draft }: { draft: SsoProviderDraft }) {
  const t = useTranslations("Settings.sso.warnings");
  const { publicDomains, github } = registrationRisks(draft);
  if (publicDomains.length === 0 && !github) return null;
  return (
    <Alert color="yellow" title={t("title")} role="status">
      <Stack gap="xs">
        {publicDomains.length > 0 && (
          <Text size="sm">
            {t("publicDomain", { domains: publicDomains.join(", ") })}
          </Text>
        )}
        {github && <Text size="sm">{t("github")}</Text>}
      </Stack>
    </Alert>
  );
}

function SsoSettingsForm({
  settings,
  form,
  formRef,
  onReload,
}: {
  settings: Settings.Detail;
  form: SettingsSave;
  formRef: RefObject<HTMLFormElement | null>;
  onReload: () => void;
}) {
  const t = useTranslations("Settings");
  const [drafts, setDrafts] = useState<SsoProviderDraft[]>(() =>
    settings.sso.providers.map(draftOf),
  );
  const { issues, pending } = form;
  // Only to suggest a secret name that will not overwrite a stored one.
  const secrets = useResource("secret.list", listSecrets);

  function update(index: number, patch: Partial<SsoProviderDraft>) {
    form.touched();
    setDrafts((list) =>
      list.map((item, current) =>
        current === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function add(type: (typeof PROVIDER_TYPES)[number]) {
    form.touched();
    setDrafts((list) => [
      ...list,
      blankProvider(type, {
        ids: list.map((item) => item.id),
        secrets: [
          ...list.map((item) => item.clientSecretRef),
          ...(secrets.data ?? []).map((secret) => secret.name),
        ],
      }),
    ]);
  }

  function remove(index: number) {
    form.touched();
    setDrafts((list) => list.filter((_, current) => current !== index));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = validateSsoSettings(drafts);
    if ("issues" in parsed) {
      form.invalid(parsed.issues);
      return;
    }
    const saved = await form.save(async () => {
      const secrets = await client.secret.list();
      const revisions = new Map(
        secrets.map((secret) => [secret.name, secret.revision]),
      );
      for (const secret of parsed.secrets) {
        const revision = revisions.get(secret.name);
        await client.secret.put(secret.name, {
          value: secret.value,
          ...(revision === undefined ? {} : { revision }),
        });
      }
      return client.settings.update({
        ...settings,
        sso: { providers: parsed.providers },
      });
    });
    if (!saved) return;
    setDrafts(parsed.providers.map(draftOf));
    invalidate("secret.list");
  }

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <Stack gap="xl">
        {hasPermissiveWildcard(settings.permission) && (
          <Alert
            color="yellow"
            title={t("permissionWarning.title")}
            role="status"
          >
            <Text size="sm">{t("permissionWarning.hint")}</Text>
          </Alert>
        )}
        <FormSection
          id="sso-settings"
          title={t("sso.title")}
          actions={
            <Menu position="bottom-end">
              <Menu.Target>
                <Button
                  type="button"
                  variant="default"
                  leftSection={<IconPlus size={16} aria-hidden />}
                  rightSection={<IconChevronDown size={14} aria-hidden />}
                  disabled={pending}
                >
                  {t("sso.add")}
                </Button>
              </Menu.Target>
              <Menu.Dropdown>
                {PROVIDER_TYPES.map((type) => (
                  <Menu.Item
                    key={type}
                    leftSection={<ProviderIcon type={type} />}
                    onClick={() => add(type)}
                  >
                    {t(`sso.types.${type}`)}
                  </Menu.Item>
                ))}
              </Menu.Dropdown>
            </Menu>
          }
        >
          <FieldIssueSummary issues={issues} id="settings-issues" />
          <SettingsFailure error={form.error} onReload={onReload} />
          <CallbackUrl />
          {drafts.length === 0 && (
            <Text size="sm" c="dimmed">
              {t("sso.empty")}
            </Text>
          )}
          {drafts.map((draft, index) => {
            const prefix = `providers.${index}`;
            return (
              <Paper
                key={index}
                withBorder
                p="md"
                role="group"
                aria-label={draft.name || draft.id || t("sso.provider")}
              >
                <Stack gap="md">
                  <Group justify="space-between" align="center" gap="sm">
                    <Text size="sm" fw={600}>
                      {draft.name || draft.id || t("sso.provider")}
                    </Text>
                    <Button
                      type="button"
                      variant="subtle"
                      color="red"
                      size="xs"
                      leftSection={<IconTrash size={14} aria-hidden />}
                      disabled={pending}
                      aria-label={t("sso.removeLabel", {
                        name: draft.name || draft.id || t("sso.provider"),
                      })}
                      onClick={() => remove(index)}
                    >
                      {t("sso.remove")}
                    </Button>
                  </Group>
                  <TextInput
                    label={t("fields.type")}
                    value={t(`sso.types.${draft.type}`)}
                    readOnly
                  />
                  <TextInput
                    id={fieldAnchorId(`${prefix}.id`)}
                    label={t("fields.id")}
                    placeholder="okta"
                    description={
                      draft.stored ? t("fields.idLockedHint") : undefined
                    }
                    readOnly={draft.stored}
                    autoComplete="off"
                    value={draft.id}
                    onChange={(event) =>
                      update(index, { id: event.currentTarget.value })
                    }
                    error={issueAt(issues, `${prefix}.id`)}
                    disabled={pending}
                    required
                  />
                  <TextInput
                    id={fieldAnchorId(`${prefix}.name`)}
                    label={t("fields.name")}
                    autoComplete="off"
                    value={draft.name}
                    onChange={(event) =>
                      update(index, { name: event.currentTarget.value })
                    }
                    error={issueAt(issues, `${prefix}.name`)}
                    disabled={pending}
                    required
                  />
                  {draft.type === "oidc" && (
                    <TextInput
                      id={fieldAnchorId(`${prefix}.issuer`)}
                      label={t("fields.issuer")}
                      placeholder="https://id.example.com"
                      autoComplete="off"
                      value={draft.issuer}
                      onChange={(event) =>
                        update(index, { issuer: event.currentTarget.value })
                      }
                      error={issueAt(issues, `${prefix}.issuer`)}
                      disabled={pending}
                      required
                    />
                  )}
                  <TextInput
                    id={fieldAnchorId(`${prefix}.clientID`)}
                    label={t("fields.clientID")}
                    autoComplete="off"
                    value={draft.clientID}
                    onChange={(event) =>
                      update(index, { clientID: event.currentTarget.value })
                    }
                    error={issueAt(issues, `${prefix}.clientID`)}
                    disabled={pending}
                    required
                  />
                  <TextInput
                    id={fieldAnchorId(`${prefix}.clientSecretRef`)}
                    label={t("fields.clientSecretRef")}
                    description={t("fields.clientSecretRefHint")}
                    placeholder="OIDC_CLIENT_SECRET"
                    autoComplete="off"
                    value={draft.clientSecretRef}
                    onChange={(event) =>
                      update(index, {
                        clientSecretRef: event.currentTarget.value,
                      })
                    }
                    error={issueAt(issues, `${prefix}.clientSecretRef`)}
                    disabled={pending}
                    required
                  />
                  <PasswordInput
                    id={fieldAnchorId(`${prefix}.clientSecret`)}
                    label={t("fields.clientSecret")}
                    description={t("fields.clientSecretHint")}
                    autoComplete="new-password"
                    value={draft.clientSecret}
                    onChange={(event) =>
                      update(index, {
                        clientSecret: event.currentTarget.value,
                      })
                    }
                    error={issueAt(issues, `${prefix}.clientSecret`)}
                    disabled={pending}
                  />
                  <TagsInput
                    id={fieldAnchorId(`${prefix}.allowedEmailDomains`)}
                    label={t("fields.allowedEmailDomains")}
                    placeholder="example.com"
                    description={t("fields.allowedEmailDomainsHint")}
                    value={draft.allowedEmailDomains}
                    onChange={(value) =>
                      update(index, { allowedEmailDomains: value })
                    }
                    error={issueAt(issues, `${prefix}.allowedEmailDomains`)}
                    disabled={pending}
                  />
                  {/* Google and GitHub accounts are never created as admin. */}
                  {draft.type === "oidc" && (
                    <Select
                      id={fieldAnchorId(`${prefix}.defaultRole`)}
                      label={t("fields.defaultRole")}
                      allowDeselect={false}
                      data={[
                        {
                          value: "contributor",
                          label: t("roles.contributor"),
                        },
                        { value: "admin", label: t("roles.admin") },
                      ]}
                      value={draft.defaultRole}
                      onChange={(value) => {
                        if (value === "admin" || value === "contributor")
                          update(index, { defaultRole: value });
                      }}
                      error={issueAt(issues, `${prefix}.defaultRole`)}
                      disabled={pending}
                    />
                  )}
                  <Switch
                    id={fieldAnchorId(`${prefix}.autoProvision`)}
                    label={t("fields.autoProvision")}
                    checked={draft.autoProvision}
                    onChange={(event) =>
                      update(index, {
                        autoProvision: event.currentTarget.checked,
                      })
                    }
                    error={issueAt(issues, `${prefix}.autoProvision`)}
                    disabled={pending}
                  />
                  <RegistrationWarning draft={draft} />
                </Stack>
              </Paper>
            );
          })}
        </FormSection>
        <SettingsSubmit form={form} />
      </Stack>
    </form>
  );
}

/** Admin platform settings: single sign-on providers with write-only client secrets. */
export function SettingsPage() {
  const t = useTranslations("Settings");
  return (
    <PlatformSettingsPage area="settings" active="/settings" intro={t("intro")}>
      {({ settings, reload, form, formRef }) => (
        <SsoSettingsForm
          settings={settings}
          form={form}
          formRef={formRef}
          onReload={reload}
        />
      )}
    </PlatformSettingsPage>
  );
}
