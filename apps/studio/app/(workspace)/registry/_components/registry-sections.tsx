"use client";

import {
  Alert,
  Anchor,
  Button,
  Group,
  List,
  Loader,
  MultiSelect,
  Select,
  Stack,
  Switch,
  TagsInput,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { Guardrail } from "@xone/contracts/guardrail";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import Link from "next/link";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { PromptEditor } from "@/app/_components/prompt-editor";
import { useOptionalAuth } from "@/app/_components/auth/auth-context";
import { RulesEditor } from "@/app/_components/rules-editor";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { isAdmin } from "@/app/_lib/roles";
import { memberships } from "@/app/_lib/workspace-scope";
import type {
  CommonFields,
  GuardrailDraft,
  PolicyDraft,
  PromptDraft,
  RegistryDraft,
  SkillDraft,
} from "../_lib/item-form";

export function BasicsSection({
  draft,
  kind,
  onChange,
  issues,
  disabled,
}: {
  draft: Pick<RegistryDraft, "name" | "description" | "category">;
  kind: Registry.Kind;
  onChange: (patch: Partial<CommonFields>) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection id="basics" title={t("sections.basics")}>
      <TextInput
        id={fieldAnchorId("name")}
        label={t("name")}
        description={t("nameHint")}
        value={draft.name}
        onChange={(event) => onChange({ name: event.currentTarget.value })}
        error={issues.name}
        required
        disabled={disabled}
      />
      <Textarea
        id={fieldAnchorId("description")}
        label={t("description")}
        description={kind === "skill" ? t("skillDescriptionHint") : undefined}
        value={draft.description}
        onChange={(event) =>
          onChange({ description: event.currentTarget.value })
        }
        error={issueAt(issues, "description")}
        autosize
        minRows={2}
        disabled={disabled}
      />
      <TextInput
        id={fieldAnchorId("category")}
        label={t("category")}
        description={t("categoryHint")}
        value={draft.category}
        onChange={(event) => onChange({ category: event.currentTarget.value })}
        error={issueAt(issues, "category")}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function PolicySection({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: PolicyDraft;
  onChange: (draft: PolicyDraft) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection id="kind-fields" title={t("sections.policy")}>
      <RulesEditor
        id={fieldAnchorId("spec.rules")}
        label={t("policy.rules")}
        rows={draft.rules}
        onChange={(rules) => onChange({ ...draft, rules })}
        error={issueAt(issues, "spec.rules")}
        description={t("policy.rulesHint")}
        disabled={disabled}
      />
      <TagsInput
        id={fieldAnchorId("spec.noRemember")}
        label={t("policy.noRemember")}
        description={t("policy.noRememberHint")}
        placeholder={t("policy.noRememberPlaceholder")}
        value={draft.noRemember}
        onChange={(noRemember) => onChange({ ...draft, noRemember })}
        error={issueAt(issues, "spec.noRemember")}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function SkillFields({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: SkillDraft;
  onChange: (draft: SkillDraft) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection id="instructions" title={t("sections.instructions")}>
      <Textarea
        id={fieldAnchorId("spec.body")}
        label={t("skill.instructions")}
        value={draft.body}
        onChange={(event) =>
          onChange({ ...draft, body: event.currentTarget.value })
        }
        error={issueAt(issues, "spec.body")}
        minRows={8}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function PromptFields({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: PromptDraft;
  onChange: (draft: PromptDraft) => void;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Registry");

  return (
    <FormSection id="prompt" title={t("sections.prompt")}>
      <PromptEditor
        id={fieldAnchorId("spec.body")}
        label={t("prompt.body")}
        value={draft.body}
        onChange={(body) => onChange({ ...draft, body })}
        error={issueAt(issues, "spec.body")}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function GuardrailSection({
  draft,
  onChange,
  issues,
  disabled,
  providers = [],
}: {
  draft: GuardrailDraft;
  onChange: (draft: GuardrailDraft) => void;
  issues: Issues;
  disabled?: boolean;
  providers?: Provider.Info[];
}) {
  const t = useTranslations("Registry");
  const user = useOptionalAuth()?.user;
  const guardTypes = (
    ["pattern", "pii", "secrets", "schema", "classifier", "http"] as const
  ).filter(
    // The server lets only admins write HTTP guardrails in isolated workspaces.
    (type) =>
      type !== "http" ||
      !user ||
      isAdmin(user) ||
      memberships(user).length === 0 ||
      draft.guardrailType === "http",
  );
  const hasAction =
    draft.guardrailType === "pattern" ||
    draft.guardrailType === "pii" ||
    draft.guardrailType === "secrets";
  const actions =
    draft.guardrailType === "pattern"
      ? (["block", "redact"] as const)
      : draft.guardrailType === "pii"
        ? (["redact", "mask", "block"] as const)
        : draft.guardrailType === "secrets"
          ? (["redact", "block"] as const)
          : (["block"] as const);
  const action = actions.includes(draft.action as never)
    ? draft.action
    : actions[0];
  const selectedProvider = providers.find(
    (item) => item.id === draft.classifierProvider,
  );
  const providerOptions = providers.map((item) => ({
    value: item.id,
    label: item.name,
  }));
  if (
    draft.classifierProvider &&
    !providerOptions.some((item) => item.value === draft.classifierProvider)
  ) {
    providerOptions.push({
      value: draft.classifierProvider,
      label: draft.classifierProvider,
    });
  }
  const modelOptions = selectedProvider
    ? [
        ...new Set([
          ...selectedProvider.models,
          ...(draft.classifierModel ? [draft.classifierModel] : []),
        ]),
      ]
    : draft.classifierModel
      ? [draft.classifierModel]
      : [];

  return (
    <FormSection id="kind-fields" title={t("sections.guardrail")}>
      <Select
        id={fieldAnchorId("spec.type")}
        label={t("guardrail.type")}
        data={guardTypes.map((type) => ({
          value: type,
          label: t(`guardrail.types.${type}`),
        }))}
        value={draft.guardrailType}
        onChange={(value) => {
          if (!value) return;
          const nextAction =
            value === "pattern"
              ? draft.action === "redact"
                ? "redact"
                : "block"
              : value === "pii"
                ? ["redact", "mask", "block"].includes(draft.action)
                  ? draft.action
                  : "redact"
                : value === "secrets"
                  ? draft.action === "block"
                    ? "block"
                    : "redact"
                  : "block";
          onChange({
            ...draft,
            guardrailType: value as Guardrail.Spec["type"],
            action: nextAction,
            stages: value === "schema" ? ["output"] : draft.stages,
          });
        }}
        allowDeselect={false}
        error={issueAt(issues, "spec.type")}
        disabled={disabled}
      />
      {hasAction && (
        <Select
          id={fieldAnchorId("spec.action")}
          label={t("guardrail.action")}
          data={actions.map((value) => ({
            value,
            label: t(`guardrail.actions.${value}`),
          }))}
          value={action}
          onChange={(value) => {
            if (value === "block" || value === "redact" || value === "mask")
              onChange({ ...draft, action: value });
          }}
          allowDeselect={false}
          error={issueAt(issues, "spec.action")}
          disabled={disabled}
        />
      )}
      {draft.guardrailType === "pattern" && (
        <>
          <TagsInput
            id={fieldAnchorId("spec.regex")}
            label={t("guardrail.regex")}
            description={t("guardrail.regexHint")}
            placeholder={t("guardrail.regexPlaceholder")}
            value={draft.regex}
            onChange={(regex) => onChange({ ...draft, regex })}
            error={issueAt(issues, "spec.regex")}
            disabled={disabled}
          />
          <TagsInput
            id={fieldAnchorId("spec.words")}
            label={t("guardrail.words")}
            description={t("guardrail.wordsHint")}
            placeholder={t("guardrail.wordsPlaceholder")}
            value={draft.words}
            onChange={(words) => onChange({ ...draft, words })}
            error={issueAt(issues, "spec.words")}
            disabled={disabled}
          />
          <Switch
            id={fieldAnchorId("spec.caseSensitive")}
            label={t("guardrail.caseSensitive")}
            checked={draft.caseSensitive}
            onChange={(event) =>
              onChange({
                ...draft,
                caseSensitive: event.currentTarget.checked,
              })
            }
            disabled={disabled}
          />
        </>
      )}
      {draft.guardrailType === "pii" && (
        <MultiSelect
          id={fieldAnchorId("spec.types")}
          label={t("guardrail.piiTypes")}
          data={Guardrail.PiiType.options.map((value) => ({
            value,
            label: t(`guardrail.pii.${value}`),
          }))}
          value={draft.piiTypes}
          onChange={(piiTypes) =>
            onChange({
              ...draft,
              piiTypes: piiTypes as Guardrail.PiiType[],
            })
          }
          error={issueAt(issues, "spec.types")}
          disabled={disabled}
        />
      )}
      {draft.guardrailType === "secrets" && (
        <MultiSelect
          id={fieldAnchorId("spec.formats")}
          label={t("guardrail.secretFormats")}
          description={t("guardrail.secretFormatsHint")}
          data={Guardrail.SecretFormat.options.map((value) => ({
            value,
            label: t(`guardrail.secrets.${value}`),
          }))}
          value={draft.formats}
          onChange={(formats) =>
            onChange({
              ...draft,
              formats: formats as Guardrail.SecretFormat[],
            })
          }
          error={issueAt(issues, "spec.formats")}
          disabled={disabled}
        />
      )}
      {draft.guardrailType === "schema" && (
        <Textarea
          id={fieldAnchorId("spec.schema")}
          label={t("guardrail.schema")}
          description={t("guardrail.schemaHint")}
          value={draft.schema}
          onChange={(event) =>
            onChange({ ...draft, schema: event.currentTarget.value })
          }
          error={issueAt(issues, "spec.schema")}
          minRows={8}
          ff="monospace"
          disabled={disabled}
        />
      )}
      {draft.guardrailType === "classifier" && (
        <>
          <Select
            id={fieldAnchorId("spec.provider")}
            label={t("guardrail.classifier.provider")}
            description={t("guardrail.classifier.providerHint")}
            placeholder={t("guardrail.classifier.providerPlaceholder")}
            data={providerOptions}
            value={draft.classifierProvider || null}
            onChange={(value) => {
              const provider = value ?? "";
              if (provider !== draft.classifierProvider)
                onChange({
                  ...draft,
                  classifierProvider: provider,
                  classifierModel: "",
                });
            }}
            searchable
            clearable
            error={issueAt(issues, "spec.provider")}
            disabled={disabled}
          />
          <Select
            id={fieldAnchorId("spec.model")}
            label={t("guardrail.classifier.model")}
            description={t("guardrail.classifier.modelHint")}
            placeholder={t("guardrail.classifier.modelPlaceholder", {
              name: selectedProvider?.models[0] ?? "?",
            })}
            data={modelOptions}
            value={draft.classifierModel || null}
            onChange={(value) =>
              onChange({ ...draft, classifierModel: value ?? "" })
            }
            searchable
            clearable
            error={issueAt(issues, "spec.model")}
            disabled={disabled}
          />
          <Textarea
            id={fieldAnchorId("spec.rubric")}
            label={t("guardrail.classifier.rubric")}
            description={t("guardrail.classifier.rubricHint")}
            placeholder={t("guardrail.classifier.rubricPlaceholder")}
            value={draft.rubric}
            onChange={(event) =>
              onChange({ ...draft, rubric: event.currentTarget.value })
            }
            error={issueAt(issues, "spec.rubric")}
            minRows={6}
            disabled={disabled}
          />
        </>
      )}
      {draft.guardrailType === "http" && (
        <>
          <TextInput
            id={fieldAnchorId("spec.url")}
            label={t("guardrail.http.url")}
            description={t("guardrail.http.urlHint")}
            placeholder={t("guardrail.http.urlPlaceholder")}
            value={draft.httpUrl}
            onChange={(event) =>
              onChange({ ...draft, httpUrl: event.currentTarget.value })
            }
            error={issueAt(issues, "spec.url")}
            disabled={disabled}
          />
          <TextInput
            id={fieldAnchorId("spec.credential.secret")}
            label={t("guardrail.http.credential")}
            description={t("guardrail.http.credentialHint")}
            placeholder={t("guardrail.http.credentialPlaceholder")}
            value={draft.credentialSecret}
            onChange={(event) =>
              onChange({
                ...draft,
                credentialSecret: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.credential.secret")}
            disabled={disabled}
          />
          <TextInput
            id={fieldAnchorId("spec.credential.header")}
            label={t("guardrail.http.header")}
            description={t("guardrail.http.headerHint")}
            value={draft.credentialHeader}
            onChange={(event) =>
              onChange({
                ...draft,
                credentialHeader: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.credential.header")}
            disabled={disabled}
          />
          <TextInput
            id={fieldAnchorId("spec.credential.prefix")}
            label={t("guardrail.http.prefix")}
            description={t("guardrail.http.prefixHint")}
            value={draft.credentialPrefix}
            onChange={(event) =>
              onChange({
                ...draft,
                credentialPrefix: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.credential.prefix")}
            disabled={disabled}
          />
          <Textarea
            id={fieldAnchorId("spec.request.template")}
            label={t("guardrail.http.template")}
            description={t("guardrail.http.templateHint")}
            value={draft.requestTemplate}
            onChange={(event) =>
              onChange({
                ...draft,
                requestTemplate: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.request.template")}
            minRows={5}
            ff="monospace"
            disabled={disabled}
          />
          <TextInput
            id={fieldAnchorId("spec.request.pointer")}
            label={t("guardrail.http.pointer")}
            description={t("guardrail.http.pointerHint")}
            value={draft.requestPointer}
            onChange={(event) =>
              onChange({
                ...draft,
                requestPointer: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.request.pointer")}
            disabled={disabled}
          />
          <TextInput
            id={fieldAnchorId("spec.verdict.pointer")}
            label={t("guardrail.http.verdictPointer")}
            description={t("guardrail.http.verdictPointerHint")}
            placeholder={t("guardrail.http.verdictPointerPlaceholder")}
            value={draft.verdictPointer}
            onChange={(event) =>
              onChange({
                ...draft,
                verdictPointer: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.verdict.pointer")}
            disabled={disabled}
          />
          <Textarea
            id={fieldAnchorId("spec.verdict.block")}
            label={t("guardrail.http.verdictBlock")}
            description={t("guardrail.http.verdictBlockHint")}
            value={draft.verdictBlock}
            onChange={(event) =>
              onChange({
                ...draft,
                verdictBlock: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.verdict.block")}
            minRows={2}
            ff="monospace"
            disabled={disabled}
          />
          <TextInput
            id={fieldAnchorId("spec.verdict.reasonPointer")}
            label={t("guardrail.http.reasonPointer")}
            description={t("guardrail.http.reasonPointerHint")}
            value={draft.verdictReasonPointer}
            onChange={(event) =>
              onChange({
                ...draft,
                verdictReasonPointer: event.currentTarget.value,
              })
            }
            error={issueAt(issues, "spec.verdict.reasonPointer")}
            disabled={disabled}
          />
        </>
      )}
      {draft.guardrailType !== "schema" && (
        <MultiSelect
          id={fieldAnchorId("spec.stages")}
          label={t("guardrail.stages")}
          description={t("guardrail.stagesHint")}
          data={Guardrail.STAGES.map((value) => ({
            value,
            label: t(`guardrail.stage.${value.replace(".", "_")}`),
          }))}
          value={draft.stages}
          onChange={(stages) =>
            onChange({
              ...draft,
              stages: stages as Guardrail.Stage[],
            })
          }
          error={issueAt(issues, "spec.stages")}
          disabled={disabled}
        />
      )}
      <Select
        id={fieldAnchorId("spec.onError")}
        label={t("guardrail.onError")}
        description={t("guardrail.onErrorHint")}
        data={Guardrail.OnError.options.map((value) => ({
          value,
          label: t(`guardrail.errors.${value}`),
        }))}
        value={draft.onError}
        onChange={(value) => {
          if (value === "allow" || value === "block" || value === "trip")
            onChange({ ...draft, onError: value });
        }}
        allowDeselect={false}
        error={issueAt(issues, "spec.onError")}
        disabled={disabled}
      />
      <TextInput
        id={fieldAnchorId("spec.reason")}
        label={t("guardrail.reason")}
        description={t("guardrail.reasonHint")}
        value={draft.reason}
        onChange={(event) =>
          onChange({ ...draft, reason: event.currentTarget.value })
        }
        error={issueAt(issues, "spec.reason")}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function UsageSection({
  usage,
  error,
  onRetry,
  notSaved = false,
}: {
  usage?: Registry.Usage;
  error?: string;
  onRetry?: () => void;
  /** A new item has no stored identity yet, so usage is only checked after saving. */
  notSaved?: boolean;
}) {
  const t = useTranslations("Registry");
  const tCommon = useTranslations("Common");

  return (
    <FormSection id="usage" title={t("usage.title")}>
      {notSaved ? (
        <Text size="sm" c="dimmed">
          {t("usage.notSaved")}
        </Text>
      ) : usage ? (
        usage.ceiling || usage.platform || usage.agents.length > 0 ? (
          <Alert
            id="registry-usage-alert"
            color="yellow"
            title={t("usage.blockedTitle")}
          >
            <Stack gap="xs">
              {usage.ceiling && <Text size="sm">{t("usage.ceilingHint")}</Text>}
              {usage.platform && (
                <Text size="sm">{t("usage.platformHint")}</Text>
              )}
              {usage.agents.length > 0 && (
                <Stack gap={4}>
                  <Text size="sm">
                    {t("usage.agentsHint", { count: usage.agents.length })}
                  </Text>
                  <List size="sm">
                    {usage.agents.map((agent) => {
                      const refText =
                        "version" in agent.ref
                          ? t("usage.pinned", { version: agent.ref.version })
                          : agent.resolvedVersion === null
                            ? t("usage.followsUnresolved", {
                                name: agent.ref.label,
                              })
                            : t("usage.follows", {
                                name: agent.ref.label,
                                version: agent.resolvedVersion,
                              });
                      const lagText =
                        agent.resolvedVersion === null
                          ? ""
                          : agent.versionsBehind > 0
                            ? t("usage.lagAhead", {
                                count: agent.versionsBehind,
                              })
                            : t("usage.upToDate");
                      return (
                        <List.Item key={agent.id}>
                          <Stack gap={0}>
                            <Anchor
                              component={Link}
                              href={`/agents/${agent.id}`}
                              size="sm"
                            >
                              {agent.name}
                            </Anchor>
                            <Text size="xs" c="dimmed">
                              {lagText ? `${refText} · ${lagText}` : refText}
                            </Text>
                          </Stack>
                        </List.Item>
                      );
                    })}
                  </List>
                </Stack>
              )}
            </Stack>
          </Alert>
        ) : (
          <Text size="sm" c="dimmed">
            {t("usage.unused")}
          </Text>
        )
      ) : error ? (
        <Alert color="red" title={t("usage.loadFailed")} role="alert">
          <Stack gap="sm">
            <Text size="sm">{error}</Text>
            {onRetry && (
              <Button
                type="button"
                variant="default"
                size="xs"
                w="fit-content"
                onClick={onRetry}
              >
                {tCommon("retry")}
              </Button>
            )}
          </Stack>
        </Alert>
      ) : (
        <Group gap="xs">
          <Loader size="sm" aria-hidden />
          <Text size="sm" c="dimmed">
            {t("usage.loading")}
          </Text>
        </Group>
      )}
    </FormSection>
  );
}
