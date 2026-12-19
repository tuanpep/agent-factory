"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { Settings } from "@xone/contracts/settings";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { useDirtyGuard } from "@/app/_components/dirty-guard";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { PermissionRulesEditor } from "@/app/_components/rules-editor";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { client } from "@/app/_lib/client";
import { conflictOf, errorMessage, mapError } from "@/app/_lib/errors";
import {
  fieldLabel,
  issueAt,
  type Issues,
  type PathLabelOptions,
} from "@/app/_lib/issues";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  changedPaths,
  defaultAgentChoices,
  toDraft,
  toInput,
  type SettingsDraft,
} from "../_lib/settings-form";

const loadSettings = () => client.settings.get();
const loadSpecs = () => client.agent.specs();

type DraftChange = (change: (last: SettingsDraft) => SettingsDraft) => void;

function NumberField({
  id,
  label,
  description,
  value,
  onChange,
  error,
  disabled,
  min,
}: {
  id: string;
  label: string;
  description?: string;
  value: number | string;
  onChange: (value: number | string) => void;
  error?: string;
  disabled?: boolean;
  min: number;
}) {
  return (
    <NumberInput
      id={id}
      label={label}
      description={description}
      value={value}
      onChange={onChange}
      error={error}
      allowDecimal={false}
      min={min}
      disabled={disabled}
    />
  );
}

function SettingsForm({
  initial,
  specs,
  onReload,
}: {
  initial: Settings.Info;
  specs: AgentSpec.Detail[];
  onReload: () => void;
}) {
  const t = useTranslations("Settings");
  const tRules = useTranslations("Rules");
  const [draft, setDraft] = useState<SettingsDraft>(() => toDraft(initial));
  const [baseline, setBaseline] = useState<SettingsDraft>(() =>
    toDraft(initial),
  );
  const [issues, setIssues] = useState<Issues>({});
  const [saveError, setSaveError] = useState<string>();
  const [conflict, setConflict] = useState<{
    message: string;
    current?: Settings.Info;
  }>();
  const [saved, setSaved] = useState(false);
  const focusRequest = useRef(false);
  const { pending, runDetailed } = useAction();
  const guard = useDirtyGuard(draft, baseline);

  useEffect(() => {
    if (!focusRequest.current) return;
    focusRequest.current = false;
    focusFirstInvalid(issues);
  }, [issues]);

  const labels: PathLabelOptions = {
    labels: {
      maxSteps: t("fields.maxSteps"),
      defaultAgent: t("fields.defaultAgent"),
      maxTokens: t("fields.maxTokens"),
      compaction: t("fields.compaction"),
      triggerTokens: t("fields.triggerTokens"),
      keepRecent: t("fields.keepRecent"),
      toolOutputMaxChars: t("fields.toolOutputMaxChars"),
      repeatLimit: t("fields.repeatLimit"),
      retry: t("fields.retry"),
      attempts: t("fields.attempts"),
      baseMs: t("fields.baseMs"),
      maxMs: t("fields.maxMs"),
      workspace: t("fields.workspace"),
      artifactWrites: t("fields.artifactWrites"),
      permission: t("fields.permission"),
      registry: t("fields.registry"),
      allowEnv: t("fields.allowEnv"),
      egress: t("fields.egress"),
      approvedInternalHosts: t("fields.approvedInternalHosts"),
      recovery: t("fields.recovery"),
      resume: t("fields.resume"),
      maxResumes: t("fields.maxResumes"),
      leaseSeconds: t("fields.leaseSeconds"),
      permissionTimeoutSeconds: t("fields.permissionTimeoutSeconds"),
    },
  };

  const edit: DraftChange = (change) => {
    setDraft(change);
    setSaved(false);
    setSaveError(undefined);
  };

  const setField = <K extends keyof SettingsDraft>(
    key: K,
    value: SettingsDraft[K],
  ) => edit((last) => ({ ...last, [key]: value }));

  const agentChoices = defaultAgentChoices(specs, draft.defaultAgent);

  async function submit() {
    if (pending || conflict) return;
    const found = toInput(draft, {
      tool: tRules("issues.tool"),
      duplicate: tRules("issues.duplicate"),
    });
    if ("issues" in found) {
      focusRequest.current = true;
      setIssues(found.issues);
      setSaveError(undefined);
      return;
    }
    setIssues({});
    setSaveError(undefined);
    const result = await runDetailed(() => client.settings.update(found.input));
    if ("failure" in result) {
      const foundConflict = conflictOf(result.failure);
      if (foundConflict) {
        const parsed = Settings.Info.safeParse(foundConflict.current);
        setConflict({
          message: errorMessage(result.failure),
          ...(parsed.success ? { current: parsed.data } : {}),
        });
        return;
      }
      const mapped = mapError(result.failure);
      setSaveError(mapped.message);
      if (Object.keys(mapped.issues).length > 0) {
        focusRequest.current = true;
        setIssues(mapped.issues);
      }
      return;
    }
    const next = toDraft(result.value);
    setDraft(next);
    setBaseline(next);
    setIssues({});
    setSaveError(undefined);
    setConflict(undefined);
    setSaved(true);
    invalidate("settings.info");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  function discard() {
    setDraft(baseline);
    setIssues({});
    setSaveError(undefined);
    setConflict(undefined);
    setSaved(false);
  }

  async function applyReload(): Promise<void> {
    let fresh = conflict?.current;
    if (!fresh) {
      try {
        fresh = await client.settings.get();
      } catch (cause) {
        setSaveError(errorMessage(cause));
        return;
      }
    }
    const next = toDraft(fresh);
    setDraft(next);
    setBaseline(next);
    setIssues({});
    setSaveError(undefined);
    setConflict(undefined);
    setSaved(false);
    onReload();
  }

  const fieldDisabled = pending;
  const saveState: SaveState = pending
    ? "saving"
    : saveError || conflict
      ? "error"
      : guard.dirty
        ? "dirty"
        : saved
          ? "saved"
          : "clean";
  const conflictDiff = conflict?.current
    ? changedPaths(draft, toDraft(conflict.current)).map((path) =>
        fieldLabel(path, labels),
      )
    : [];

  return (
    <form onSubmit={handleSubmit} noValidate>
      <PageContainer variant="form">
        <Stack gap="lg">
          <PageHeader title={t("title")} />
          {saveError && (
            <Alert color="red" title={t("failed")} role="alert">
              <Text size="sm">{saveError}</Text>
            </Alert>
          )}
          {conflict && (
            <Alert color="red" title={t("conflict.title")} role="alert">
              <Stack gap="xs">
                <Text size="sm">{conflict.message}</Text>
                <Text size="sm">{t("conflict.hint")}</Text>
                {conflictDiff.length > 0 && (
                  <Text size="sm">
                    {t("conflict.diff")} {conflictDiff.join(", ")}
                  </Text>
                )}
                <Button
                  type="button"
                  variant="default"
                  size="xs"
                  w="fit-content"
                  onClick={() => void applyReload()}
                >
                  {t("actions.reload")}
                </Button>
              </Stack>
            </Alert>
          )}
          <Card withBorder padding="md" radius="sm">
            <Stack gap="lg">
              <FieldIssueSummary issues={issues} labels={labels} />
              <FormSection id="runtime" title={t("sections.runtime")}>
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <NumberField
                    id={fieldAnchorId("maxSteps")}
                    label={t("fields.maxSteps")}
                    value={draft.maxSteps}
                    onChange={(value) => setField("maxSteps", value)}
                    error={issueAt(issues, "maxSteps")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                  <Select
                    id={fieldAnchorId("defaultAgent")}
                    label={t("fields.defaultAgent")}
                    description={t("hints.defaultAgent")}
                    placeholder={t("defaultAgentPlaceholder")}
                    data={agentChoices.map((name) => ({
                      value: name,
                      label: name,
                    }))}
                    value={draft.defaultAgent || null}
                    onChange={(value) => setField("defaultAgent", value ?? "")}
                    error={issueAt(issues, "defaultAgent")}
                    clearable
                    disabled={fieldDisabled}
                  />
                  <NumberField
                    id={fieldAnchorId("maxTokens")}
                    label={t("fields.maxTokens")}
                    value={draft.maxTokens}
                    onChange={(value) => setField("maxTokens", value)}
                    error={issueAt(issues, "maxTokens")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                  <NumberField
                    id={fieldAnchorId("permissionTimeoutSeconds")}
                    label={t("fields.permissionTimeoutSeconds")}
                    description={t("hints.permissionTimeoutSeconds")}
                    value={draft.permissionTimeoutSeconds}
                    onChange={(value) =>
                      setField("permissionTimeoutSeconds", value)
                    }
                    error={issueAt(issues, "permissionTimeoutSeconds")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                  <NumberField
                    id={fieldAnchorId("toolOutputMaxChars")}
                    label={t("fields.toolOutputMaxChars")}
                    description={t("hints.toolOutputMaxChars")}
                    value={draft.toolOutputMaxChars}
                    onChange={(value) => setField("toolOutputMaxChars", value)}
                    error={issueAt(issues, "toolOutputMaxChars")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                  <NumberField
                    id={fieldAnchorId("repeatLimit")}
                    label={t("fields.repeatLimit")}
                    description={t("hints.repeatLimit")}
                    value={draft.repeatLimit}
                    onChange={(value) => setField("repeatLimit", value)}
                    error={issueAt(issues, "repeatLimit")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                  <NumberField
                    id={fieldAnchorId("compaction.triggerTokens")}
                    label={t("fields.triggerTokens")}
                    description={t("hints.compaction")}
                    value={draft.compaction.triggerTokens}
                    onChange={(value) =>
                      edit((last) => ({
                        ...last,
                        compaction: {
                          ...last.compaction,
                          triggerTokens: value,
                        },
                      }))
                    }
                    error={issueAt(issues, "compaction.triggerTokens")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                  <NumberField
                    id={fieldAnchorId("compaction.keepRecent")}
                    label={t("fields.keepRecent")}
                    value={draft.compaction.keepRecent}
                    onChange={(value) =>
                      edit((last) => ({
                        ...last,
                        compaction: { ...last.compaction, keepRecent: value },
                      }))
                    }
                    error={issueAt(issues, "compaction.keepRecent")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                </SimpleGrid>
              </FormSection>
              <FormSection
                id="retries"
                title={t("sections.retries")}
                description={t("hints.retry")}
              >
                <SimpleGrid cols={{ base: 1, sm: 3 }}>
                  <NumberField
                    id={fieldAnchorId("retry.attempts")}
                    label={t("fields.attempts")}
                    value={draft.retry.attempts}
                    onChange={(value) =>
                      edit((last) => ({
                        ...last,
                        retry: { ...last.retry, attempts: value },
                      }))
                    }
                    error={issueAt(issues, "retry.attempts")}
                    disabled={fieldDisabled}
                    min={0}
                  />
                  <NumberField
                    id={fieldAnchorId("retry.baseMs")}
                    label={t("fields.baseMs")}
                    value={draft.retry.baseMs}
                    onChange={(value) =>
                      edit((last) => ({
                        ...last,
                        retry: { ...last.retry, baseMs: value },
                      }))
                    }
                    error={issueAt(issues, "retry.baseMs")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                  <NumberField
                    id={fieldAnchorId("retry.maxMs")}
                    label={t("fields.maxMs")}
                    value={draft.retry.maxMs}
                    onChange={(value) =>
                      edit((last) => ({
                        ...last,
                        retry: { ...last.retry, maxMs: value },
                      }))
                    }
                    error={issueAt(issues, "retry.maxMs")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                </SimpleGrid>
              </FormSection>
              <FormSection id="workspace" title={t("sections.workspace")}>
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <TextInput
                    id={fieldAnchorId("workspace")}
                    label={t("fields.workspace")}
                    description={t("hints.workspace")}
                    value={draft.workspace}
                    onChange={(event) =>
                      setField("workspace", event.currentTarget.value)
                    }
                    error={issueAt(issues, "workspace")}
                    disabled={fieldDisabled}
                  />
                  <Switch
                    id={fieldAnchorId("artifactWrites")}
                    label={t("fields.artifactWrites")}
                    description={t("hints.artifactWrites")}
                    checked={draft.artifactWrites}
                    onChange={(event) =>
                      setField("artifactWrites", event.currentTarget.checked)
                    }
                    error={issueAt(issues, "artifactWrites")}
                    disabled={fieldDisabled}
                  />
                </SimpleGrid>
              </FormSection>
              <FormSection id="permissions" title={t("sections.permissions")}>
                <PermissionRulesEditor
                  id={fieldAnchorId("permission")}
                  label={t("fields.permission")}
                  rows={draft.rules}
                  onChange={(rules) => setField("rules", rules)}
                  error={issueAt(issues, "permission")}
                  disabled={fieldDisabled}
                />
              </FormSection>
              <FormSection id="environment" title={t("sections.environment")}>
                <TagsInput
                  id={fieldAnchorId("registry.allowEnv")}
                  label={t("fields.allowEnv")}
                  description={t("hints.allowEnv")}
                  placeholder={t("allowEnvPlaceholder")}
                  value={draft.allowEnv}
                  onChange={(value) => setField("allowEnv", value)}
                  error={issueAt(issues, "registry.allowEnv")}
                  maxTags={100}
                  disabled={fieldDisabled}
                />
                <TagsInput
                  id={fieldAnchorId("egress.approvedInternalHosts")}
                  label={t("fields.approvedInternalHosts")}
                  description={t("hints.approvedInternalHosts")}
                  placeholder={t("approvedHostsPlaceholder")}
                  value={draft.approvedInternalHosts}
                  onChange={(value) => setField("approvedInternalHosts", value)}
                  error={issueAt(issues, "egress.approvedInternalHosts")}
                  maxTags={100}
                  disabled={fieldDisabled}
                />
              </FormSection>
              <FormSection id="recovery" title={t("sections.recovery")}>
                <SimpleGrid cols={{ base: 1, sm: 3 }}>
                  <Switch
                    id={fieldAnchorId("recovery.resume")}
                    label={t("fields.resume")}
                    description={t("hints.resume")}
                    checked={draft.recovery.resume}
                    onChange={(event) =>
                      edit((last) => ({
                        ...last,
                        recovery: {
                          ...last.recovery,
                          resume: event.currentTarget.checked,
                        },
                      }))
                    }
                    error={issueAt(issues, "recovery.resume")}
                    disabled={fieldDisabled}
                  />
                  <NumberField
                    id={fieldAnchorId("recovery.maxResumes")}
                    label={t("fields.maxResumes")}
                    description={t("hints.maxResumes")}
                    value={draft.recovery.maxResumes}
                    onChange={(value) =>
                      edit((last) => ({
                        ...last,
                        recovery: { ...last.recovery, maxResumes: value },
                      }))
                    }
                    error={issueAt(issues, "recovery.maxResumes")}
                    disabled={fieldDisabled}
                    min={0}
                  />
                  <NumberField
                    id={fieldAnchorId("recovery.leaseSeconds")}
                    label={t("fields.leaseSeconds")}
                    description={t("hints.leaseSeconds")}
                    value={draft.recovery.leaseSeconds}
                    onChange={(value) =>
                      edit((last) => ({
                        ...last,
                        recovery: { ...last.recovery, leaseSeconds: value },
                      }))
                    }
                    error={issueAt(issues, "recovery.leaseSeconds")}
                    disabled={fieldDisabled}
                    min={1}
                  />
                </SimpleGrid>
              </FormSection>
            </Stack>
          </Card>
        </Stack>
      </PageContainer>
      <StickyActionBar>
        <SaveStatus
          state={saveState}
          error={conflict ? t("conflict.title") : saveError}
        />
        <Group gap="sm">
          <Button
            type="button"
            variant="default"
            onClick={discard}
            disabled={pending || !guard.dirty}
          >
            {t("actions.discard")}
          </Button>
          <Button
            type="submit"
            loading={pending}
            disabled={pending || Boolean(conflict) || !guard.dirty}
          >
            {t("actions.save")}
          </Button>
        </Group>
      </StickyActionBar>
    </form>
  );
}

/** Admin screen for persisted platform behavior settings. */
export function SettingsPage() {
  const t = useTranslations("Settings");
  const settings = useResource("settings.info", loadSettings);
  const specs = useResource("agent.specs", loadSpecs);
  const reload = () => {
    settings.reload();
    specs.reload();
  };

  if (settings.data === undefined || specs.data === undefined) {
    const failure = settings.error ?? specs.error;
    return (
      <PageContainer variant="form">
        <Stack gap="lg">
          <PageHeader title={t("title")} />
          <Card withBorder padding="md" radius="sm">
            <LoadState
              error={failure === undefined ? undefined : errorMessage(failure)}
              onRetry={reload}
            />
          </Card>
        </Stack>
      </PageContainer>
    );
  }

  return (
    <SettingsForm
      initial={settings.data}
      specs={specs.data}
      onReload={reload}
    />
  );
}
