"use client";

import {
  Alert,
  Button,
  Group,
  MultiSelect,
  NumberInput,
  Paper,
  PasswordInput,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import type { Settings } from "@xone/contracts/settings";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent, type RefObject } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
} from "@/app/_components/field-issue-summary";
import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { FormSection } from "@/app/_components/form-section";
import {
  PlatformSettingsPage,
  SettingsFailure,
  SettingsSubmit,
  type SettingsSave,
} from "@/app/_components/platform-settings";
import { client } from "@/app/_lib/client";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { invalidate } from "@/app/_lib/use-request";
import { hasPermissiveWildcard } from "../_lib/permission-rules";
import {
  rerankerDraft,
  validateReranker,
  type RerankerDraft,
} from "../_lib/reranker-settings";
import {
  blankProvider,
  draftOf,
  githubProvider,
  googleProvider,
  validateSsoSettings,
  type SsoProviderDraft,
} from "../_lib/sso-settings";
import {
  serviceDraft,
  validateServices,
} from "../_lib/processing-settings";
import { validateRunLimits } from "../_lib/run-limits";
import { CreateWorkspace } from "./create-workspace";
import { ProcessingSection } from "./processing-section";
import { SensitiveDataSection } from "./sensitive-data-section";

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
  const session = useOptionalAuth();
  const adminID = session?.user.id;
  const refresh = session?.refresh;
  const [drafts, setDrafts] = useState<SsoProviderDraft[]>(() =>
    settings.sso.providers.map(draftOf),
  );
  const [processingMode, setProcessingMode] = useState(
    settings.processing.mode,
  );
  const [services, setServices] = useState(() =>
    settings.processing.services.map(serviceDraft),
  );
  const [sensitiveData, setSensitiveData] = useState(settings.sensitiveData);
  const [exportContent, setExportContent] = useState(
    settings.telemetry.exportContent,
  );
  const [reranker, setReranker] = useState(() =>
    rerankerDraft(settings.knowledge.reranker),
  );
  const [perUser, setPerUser] = useState<number | string>(
    settings.runLimits.perUser ?? "",
  );
  const [total, setTotal] = useState<number | string>(
    settings.runLimits.total ?? "",
  );
  const [enforceWorkspaces, setEnforceWorkspaces] = useState(
    settings.workspaces.enforce,
  );
  const [featured, setFeatured] = useState(settings.directoryFeatured);
  const [agents, setAgents] = useState<{ value: string; label: string }[]>([]);
  useEffect(() => {
    void client.agent.list().then((listed) => {
      setAgents(
        listed.map((agent) => ({ value: agent.id, label: agent.name })),
      );
    });
  }, []);
  const { issues, pending } = form;

  function updateReranker(patch: Partial<RerankerDraft>) {
    form.touched();
    setReranker((current) => ({ ...current, ...patch }));
  }

  function update(index: number, patch: Partial<SsoProviderDraft>) {
    form.touched();
    setDrafts((list) =>
      list.map((item, current) =>
        current === index ? { ...item, ...patch } : item,
      ),
    );
  }

  function add(draft: SsoProviderDraft = blankProvider()) {
    form.touched();
    setDrafts((list) => [...list, draft]);
  }

  function remove(index: number) {
    form.touched();
    setDrafts((list) => list.filter((_, current) => current !== index));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = validateSsoSettings(drafts, adminID);
    const ranking = validateReranker(reranker);
    const limits = validateRunLimits({ perUser, total });
    const processing = validateServices(services);
    const noTypes: Issues = sensitiveData.types.length
      ? {}
      : { "sensitiveData.types": t("sensitiveData.noTypes") };
    if (
      "issues" in parsed ||
      "issues" in ranking ||
      "issues" in limits ||
      "issues" in processing ||
      !sensitiveData.types.length
    ) {
      form.invalid({
        ...("issues" in parsed ? parsed.issues : {}),
        ...("issues" in ranking ? ranking.issues : {}),
        ...("issues" in limits ? limits.issues : {}),
        ...("issues" in processing ? processing.issues : {}),
        ...noTypes,
      });
      return;
    }
    const writes = [
      ...parsed.secrets,
      ...(ranking.secret ? [ranking.secret] : []),
    ];
    const saved = await form.save(async () => {
      const secrets = await client.secret.list();
      const revisions = new Map(
        secrets.map((secret) => [secret.name, secret.revision]),
      );
      for (const secret of writes) {
        const revision = revisions.get(secret.name);
        await client.secret.put(secret.name, {
          value: secret.value,
          ...(revision === undefined ? {} : { revision }),
        });
      }
      return client.settings.update({
        ...settings,
        sso: { providers: parsed.providers },
        processing: {
          mode: processingMode,
          services: processing.services,
        },
        sensitiveData,
        telemetry: { exportContent },
        knowledge: { ...settings.knowledge, reranker: ranking.reranker },
        runLimits: limits.runLimits,
        workspaces: { enforce: enforceWorkspaces },
        directoryFeatured: featured,
      });
    });
    if (!saved) return;
    // The shell reads isolation from the signed-in account.
    if (enforceWorkspaces !== settings.workspaces.enforce) await refresh?.();
    setDrafts(parsed.providers.map(draftOf));
    setReranker(rerankerDraft(ranking.reranker));
    setServices(processing.services.map(serviceDraft));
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
            <Group gap="xs">
              <Button
                type="button"
                variant="default"
                disabled={pending}
                onClick={() => add(googleProvider())}
              >
                {t("sso.addGoogle")}
              </Button>
              <Button
                type="button"
                variant="default"
                disabled={pending}
                onClick={() => add(githubProvider())}
              >
                {t("sso.addGithub")}
              </Button>
              <Button
                type="button"
                variant="default"
                leftSection={<IconPlus size={16} aria-hidden />}
                disabled={pending}
                onClick={() => add()}
              >
                {t("sso.add")}
              </Button>
            </Group>
          }
        >
          <FieldIssueSummary issues={issues} id="settings-issues" />
          <SettingsFailure error={form.error} onReload={onReload} />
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
                  <Select
                    id={fieldAnchorId(`${prefix}.kind`)}
                    label={t("fields.kind")}
                    data={[
                      { value: "oidc", label: t("fields.kindOidc") },
                      { value: "github", label: t("fields.kindGithub") },
                    ]}
                    value={draft.kind}
                    onChange={(value) =>
                      update(index, {
                        kind: value === "github" ? "github" : "oidc",
                        issuer:
                          value === "github"
                            ? "https://github.com"
                            : draft.issuer,
                      })
                    }
                    disabled={pending}
                    allowDeselect={false}
                  />
                  {draft.kind !== "github" && (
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
        <FormSection id="reranker-settings" title={t("reranker.title")}>
          <Switch
            label={t("reranker.enabled")}
            description={t("reranker.enabledHint")}
            checked={reranker.enabled}
            onChange={(event) =>
              updateReranker({ enabled: event.currentTarget.checked })
            }
            disabled={pending}
          />
          {reranker.enabled && (
            <Stack gap="md">
              <TextInput
                id={fieldAnchorId("reranker.url")}
                label={t("reranker.url")}
                description={t("reranker.urlHint")}
                autoComplete="off"
                placeholder="https://rerank.example.com/v1/rerank"
                required
                value={reranker.url}
                onChange={(event) =>
                  updateReranker({ url: event.currentTarget.value })
                }
                error={issueAt(issues, "reranker.url")}
                disabled={pending}
              />
              <TextInput
                id={fieldAnchorId("reranker.model")}
                label={t("reranker.model")}
                autoComplete="off"
                value={reranker.model}
                onChange={(event) =>
                  updateReranker({ model: event.currentTarget.value })
                }
                error={issueAt(issues, "reranker.model")}
                disabled={pending}
              />
              <TextInput
                id={fieldAnchorId("reranker.apiKeyRef")}
                label={t("reranker.apiKeyRef")}
                description={t("reranker.apiKeyRefHint")}
                autoComplete="off"
                placeholder="RERANKER_API_KEY"
                value={reranker.apiKeyRef}
                onChange={(event) =>
                  updateReranker({ apiKeyRef: event.currentTarget.value })
                }
                error={issueAt(issues, "reranker.apiKeyRef")}
                disabled={pending}
              />
              <PasswordInput
                id={fieldAnchorId("reranker.apiKey")}
                label={t("reranker.apiKey")}
                description={t("reranker.apiKeyHint")}
                autoComplete="new-password"
                value={reranker.apiKey}
                onChange={(event) =>
                  updateReranker({ apiKey: event.currentTarget.value })
                }
                error={issueAt(issues, "reranker.apiKey")}
                disabled={pending}
              />
              <NumberInput
                id={fieldAnchorId("reranker.timeoutMs")}
                label={t("reranker.timeoutMs")}
                description={t("reranker.timeoutMsHint")}
                min={100}
                max={10000}
                value={reranker.timeoutMs}
                onChange={(value) => updateReranker({ timeoutMs: value })}
                error={issueAt(issues, "reranker.timeoutMs")}
                disabled={pending}
              />
              <NumberInput
                id={fieldAnchorId("reranker.candidates")}
                label={t("reranker.candidates")}
                description={t("reranker.candidatesHint")}
                min={2}
                max={50}
                value={reranker.candidates}
                onChange={(value) => updateReranker({ candidates: value })}
                error={issueAt(issues, "reranker.candidates")}
                disabled={pending}
              />
            </Stack>
          )}
        </FormSection>
        <FormSection id="run-limit-settings" title={t("runLimits.title")}>
          <Text size="sm" c="dimmed">
            {t("runLimits.hint")}
          </Text>
          {(
            [
              ["perUser", perUser, setPerUser],
              ["total", total, setTotal],
            ] as const
          ).map(([key, value, set]) => (
            <NumberInput
              key={key}
              id={fieldAnchorId(`runLimits.${key}`)}
              label={t(`runLimits.${key}`)}
              placeholder={t("runLimits.unlimited")}
              min={1}
              allowDecimal={false}
              allowNegative={false}
              value={value}
              onChange={(next) => {
                form.touched();
                set(next);
              }}
              error={issueAt(issues, `runLimits.${key}`)}
              disabled={pending}
            />
          ))}
        </FormSection>
        <FormSection id="workspace-settings" title={t("workspaces.title")}>
          <Switch
            label={t("workspaces.enforce")}
            description={t("workspaces.enforceHint")}
            checked={enforceWorkspaces}
            onChange={(event) => {
              form.touched();
              setEnforceWorkspaces(event.currentTarget.checked);
            }}
            disabled={pending}
          />
          {settings.workspaces.enforce && (
            <CreateWorkspace
              disabled={
                pending ||
                form.saveState === "dirty" ||
                form.saveState === "error"
              }
            />
          )}
        </FormSection>
        <FormSection id="directory-settings" title={t("directory.title")}>
          <MultiSelect
            label={t("directory.featured")}
            description={t("directory.featuredHint")}
            data={agents}
            value={featured}
            onChange={(next) => {
              form.touched();
              setFeatured(next);
            }}
            disabled={pending}
            searchable
          />
        </FormSection>
        <ProcessingSection
          mode={processingMode}
          services={services}
          issues={issues}
          disabled={pending}
          onMode={(mode) => {
            form.touched();
            setProcessingMode(mode);
          }}
          onServices={(next) => {
            form.touched();
            setServices(next);
          }}
        />
        <SensitiveDataSection
          value={sensitiveData}
          issues={issues}
          disabled={pending}
          onChange={(next) => {
            form.touched();
            setSensitiveData(next);
          }}
        />
        <FormSection id="telemetry-settings" title={t("telemetry.title")}>
          <Switch
            label={t("telemetry.exportContent")}
            description={t("telemetry.exportContentHint")}
            checked={exportContent}
            onChange={(event) => {
              form.touched();
              setExportContent(event.currentTarget.checked);
            }}
            disabled={pending}
          />
        </FormSection>
        <SettingsSubmit form={form} />
      </Stack>
    </form>
  );
}

/** Admin platform settings: single sign-on providers, the knowledge search reranker, run limits and telemetry content. */
export function SettingsPage() {
  const t = useTranslations("Settings");
  return (
    <PlatformSettingsPage
      area="settings"
      active="/admin/settings"
      intro={t("intro")}
    >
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
