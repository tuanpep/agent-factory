"use client";

import {
  Alert,
  Button,
  Group,
  MultiSelect,
  Paper,
  PasswordInput,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Settings } from "@xone/contracts/settings";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import { client } from "@/app/_lib/client";
import { mapError, type MappedError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import { hasPermissiveWildcard } from "../_lib/permission-rules";
import {
  blankProvider,
  draftOf,
  validateSsoSettings,
  type SsoProviderDraft,
} from "../_lib/sso-settings";
import { ModelProfilesSection } from "./model-profiles-section";

const loadSettings = () => client.settings.get();

function SsoSettingsForm({
  settings,
  guardrails,
  providers,
  onReload,
}: {
  settings: Settings.Detail;
  guardrails: readonly Registry.Summary[];
  providers: readonly Provider.Info[];
  onReload: () => void;
}) {
  const t = useTranslations("Settings");
  const [drafts, setDrafts] = useState<SsoProviderDraft[]>(() =>
    settings.sso.providers.map(draftOf),
  );
  const [platformGuardrails, setPlatformGuardrails] = useState<string[]>(() => [
    ...settings.guardrails,
  ]);
  const [profiles, setProfiles] = useState(() => settings.modelProfiles ?? []);
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const [saveState, setSaveState] = useState<SaveState>("clean");
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  function update(index: number, patch: Partial<SsoProviderDraft>) {
    setSaveState("dirty");
    setDrafts((list) =>
      list.map((item, current) =>
        current === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function add() {
    setSaveState("dirty");
    setDrafts((list) => [...list, blankProvider()]);
  }

  function remove(index: number) {
    setSaveState("dirty");
    setDrafts((list) => list.filter((_, current) => current !== index));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const parsed = validateSsoSettings(drafts);
    if ("issues" in parsed) {
      setIssues(parsed.issues);
      if (formRef.current) focusFirstInvalid(parsed.issues, formRef.current);
      return;
    }
    setIssues({});
    setSaveState("saving");
    const result = await runDetailed(async () => {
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
        guardrails: platformGuardrails,
        modelProfiles: profiles,
        sso: { providers: parsed.providers },
      });
    });
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped);
      setSaveState("error");
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    setDrafts(parsed.providers.map(draftOf));
    invalidate("settings.info");
    invalidate("secret.list");
    setSaveState("saved");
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
            <Button
              type="button"
              variant="default"
              leftSection={<IconPlus size={16} aria-hidden />}
              disabled={pending}
              onClick={add}
            >
              {t("sso.add")}
            </Button>
          }
        >
          <FieldIssueSummary issues={issues} id="settings-issues" />
          {error && (
            <Alert color="red" title={t("failed")} role="alert">
              <Stack gap="sm">
                <Text size="sm">{error.message}</Text>
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  w="fit-content"
                  onClick={onReload}
                >
                  {t("reload")}
                </Button>
              </Stack>
            </Alert>
          )}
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
                    id={fieldAnchorId(`${prefix}.id`)}
                    label={t("fields.id")}
                    placeholder="okta"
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
                    value={draft.allowedEmailDomains}
                    onChange={(value) =>
                      update(index, { allowedEmailDomains: value })
                    }
                    error={issueAt(issues, `${prefix}.allowedEmailDomains`)}
                    disabled={pending}
                  />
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
                </Stack>
              </Paper>
            );
          })}
        </FormSection>
        <FormSection
          id="platform-guardrails"
          title={t("guardrails.title")}
          description={t("guardrails.description")}
        >
          <MultiSelect
            id={fieldAnchorId("guardrails")}
            label={t("guardrails.label")}
            data={guardrails.map((item) => ({
              value: item.id,
              label: item.name,
            }))}
            value={platformGuardrails}
            onChange={(value) => {
              setSaveState("dirty");
              setPlatformGuardrails(value);
            }}
            placeholder={t("guardrails.placeholder")}
            searchable
            disabled={pending}
          />
        </FormSection>
        <ModelProfilesSection
          profiles={profiles}
          providers={providers}
          issues={issues}
          disabled={pending}
          onChange={(next) => {
            setSaveState("dirty");
            setProfiles(next);
          }}
        />
        <Group gap="sm">
          <Button type="submit" loading={pending}>
            {t("save")}
          </Button>
          <SaveStatus state={saveState} error={error?.message} />
        </Group>
      </Stack>
    </form>
  );
}

/** Admin platform settings: OIDC single sign-on providers with write-only client secrets. */
export function SettingsPage() {
  const t = useTranslations("Settings");
  const resource = useResource<Settings.Detail>("settings.info", loadSettings);
  const guardrails = useResource("registry.list:guardrail", () =>
    client.registry.list({ kind: "guardrail" }),
  );
  const providers = useResource("provider.list", () => client.provider.list());

  return (
    <PageContainer variant="form">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Text c="dimmed">{t("intro")}</Text>
        {resource.data === undefined ? (
          <LoadState
            error={
              resource.error === undefined
                ? undefined
                : mapError(resource.error).message
            }
            onRetry={resource.reload}
          />
        ) : (
          <SsoSettingsForm
            settings={resource.data}
            guardrails={guardrails.data ?? []}
            providers={providers.data ?? []}
            onReload={resource.reload}
          />
        )}
      </Stack>
    </PageContainer>
  );
}
