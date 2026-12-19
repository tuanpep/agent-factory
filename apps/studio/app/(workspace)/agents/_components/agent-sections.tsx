"use client";

import {
  ActionIcon,
  Box,
  Group,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { Agent } from "@xone/contracts/agent";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Provider } from "@xone/contracts/provider";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { OrderedList } from "@/app/_components/ordered-list";
import { RulesEditor } from "@/app/_components/rules-editor";
import { choices, issueAt, type Issues } from "@/app/_lib/issues";
import { moveItem, type AgentDraft } from "../_lib/agent-form";
import { ToolFields } from "./tool-fields";

type Patch = (patch: Partial<AgentDraft>) => void;

export function BasicsSection({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");

  return (
    <FormSection
      id="basics"
      title={t("sections.basics")}
      description={t("basicsHint")}
    >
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
        value={draft.description ?? ""}
        onChange={(event) =>
          onChange({ description: event.currentTarget.value })
        }
        error={issueAt(issues, "description")}
        autosize
        minRows={2}
        disabled={disabled}
      />
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <TextInput
          id={fieldAnchorId("category")}
          label={t("category")}
          description={t("categoryHint")}
          value={draft.category}
          onChange={(event) =>
            onChange({ category: event.currentTarget.value })
          }
          error={issues.category}
          disabled={disabled}
        />
        <Select
          id={fieldAnchorId("mode")}
          label={t("mode")}
          data={Agent.Mode.options.map((value) => ({
            value,
            label: t(`modes.${value}`),
          }))}
          value={draft.mode}
          onChange={(value) => {
            if (value) onChange({ mode: Agent.Mode.parse(value) });
          }}
          allowDeselect={false}
          error={issues.mode}
          disabled={disabled}
        />
      </SimpleGrid>
    </FormSection>
  );
}

export function PromptSection({
  draft,
  onChange,
  issues,
  prompts,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  prompts: Registry.Summary[];
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");
  const names = new Map(prompts.map((item) => [item.id, item.name]));
  const nameOf = (id: string) => names.get(id) ?? id;
  const promptsError = issueAt(issues, "prompts");
  const promptsErrorId = `${fieldAnchorId("prompts")}-error`;
  const options = prompts
    .filter((item) => !draft.prompts.includes(item.id))
    .map((item) => ({ value: item.id, label: item.name }));

  return (
    <FormSection
      id="prompt"
      title={t("sections.prompt")}
      description={t("promptsHint")}
    >
      <Box id={fieldAnchorId("prompts")}>
        <Stack gap="xs">
          <Text size="sm" fw={500}>
            {t("prompts")}
          </Text>
          <Select
            aria-label={t("addPrompt")}
            placeholder={t("selectPrompt")}
            data={options}
            value={null}
            onChange={(value) => {
              if (value) onChange({ prompts: [...draft.prompts, value] });
            }}
            searchable
            clearable={false}
            disabled={disabled || options.length === 0}
          />
          {draft.prompts.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("noPromptBlocks")}
            </Text>
          ) : (
            <OrderedList
              label={t("prompts")}
              describedBy={promptsError ? promptsErrorId : undefined}
              items={draft.prompts}
              getKey={(id, index) => `${id}:${index}`}
              getLabel={(id) => nameOf(id)}
              onMove={(from, to) =>
                onChange({ prompts: moveItem(draft.prompts, from, to) })
              }
              disabled={disabled}
            >
              {(id, index) => (
                <Group
                  justify="space-between"
                  gap="xs"
                  wrap="nowrap"
                  align="center"
                >
                  <Text size="sm">{nameOf(id)}</Text>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    size="lg"
                    aria-label={t("removePrompt", { name: nameOf(id) })}
                    onClick={() =>
                      onChange({
                        prompts: draft.prompts.filter((_, at) => at !== index),
                      })
                    }
                    disabled={disabled}
                  >
                    <IconTrash size={16} aria-hidden />
                  </ActionIcon>
                </Group>
              )}
            </OrderedList>
          )}
          {promptsError && (
            <Text id={promptsErrorId} size="xs" c="red" role="alert">
              {promptsError}
            </Text>
          )}
        </Stack>
      </Box>
      <Textarea
        id={fieldAnchorId("prompt")}
        label={t("prompt")}
        value={draft.prompt ?? ""}
        onChange={(event) => onChange({ prompt: event.currentTarget.value })}
        error={issues.prompt}
        minRows={6}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function ToolsSection({
  draft,
  onChange,
  issues,
  servers,
  toolboxes,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  servers: Registry.Summary[];
  toolboxes: Toolbox.Summary[];
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");
  return (
    <FormSection
      id="tools"
      title={t("sections.tools")}
      description={t("toolsHint")}
    >
      <ToolFields
        value={draft.tools}
        onChange={(tools) => onChange({ tools })}
        servers={servers}
        toolboxes={toolboxes}
        issues={issues}
        disabled={disabled}
      />
    </FormSection>
  );
}

export function ReferencesSection({
  draft,
  onChange,
  issues,
  items,
  agents,
  selfID,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  items: Registry.Summary[];
  agents: AgentSpec.Detail[];
  selfID?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");
  const ofKind = (kind: Registry.Kind) =>
    items.filter((item) => item.kind === kind);
  const skills = ofKind("skill");
  const policyItems = ofKind("policy");
  const policyNames = new Map(policyItems.map((item) => [item.id, item.name]));
  const policyName = (id: string) => policyNames.get(id) ?? id;
  const policyOptions = policyItems
    .filter((item) => !draft.policies.includes(item.id))
    .map((item) => ({ value: item.id, label: item.name }));
  const subagentItems = agents
    .map(({ spec }) => spec)
    .filter((spec) => spec.id !== selfID);
  const policiesIssue = issueAt(issues, "policies");
  const policiesErrorId = `${fieldAnchorId("policies")}-error`;

  return (
    <FormSection
      id="references"
      title={t("sections.references")}
      description={t("referencesHint")}
    >
      <MultiSelect
        id={fieldAnchorId("skills")}
        label={t("skills")}
        description={t("skillsHint")}
        data={choices(skills, draft.skills)}
        value={draft.skills}
        onChange={(skills) => onChange({ skills })}
        error={issueAt(issues, "skills")}
        searchable
        disabled={disabled}
      />
      <MultiSelect
        id={fieldAnchorId("subagents")}
        label={t("subagents")}
        description={t("subagentsHint")}
        data={choices(subagentItems, draft.subagents)}
        value={draft.subagents}
        onChange={(subagents) => onChange({ subagents })}
        error={issueAt(issues, "subagents")}
        searchable
        disabled={disabled}
      />
      <Box id={fieldAnchorId("policies")}>
        <Stack gap="xs">
          <Stack gap={2}>
            <Text size="sm" fw={500}>
              {t("policies")}
            </Text>
            <Text size="xs" c="dimmed">
              {t("policiesHint")}
            </Text>
          </Stack>
          <Select
            aria-label={t("addPolicy")}
            placeholder={t("selectPolicy")}
            data={policyOptions}
            value={null}
            onChange={(value) => {
              if (value) onChange({ policies: [...draft.policies, value] });
            }}
            searchable
            clearable={false}
            disabled={disabled || policyOptions.length === 0}
          />
          {draft.policies.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("noPolicies")}
            </Text>
          ) : (
            <OrderedList
              label={t("policies")}
              describedBy={policiesIssue ? policiesErrorId : undefined}
              items={draft.policies}
              getKey={(id, index) => `${id}:${index}`}
              getLabel={(id) => policyName(id)}
              onMove={(from, to) =>
                onChange({ policies: moveItem(draft.policies, from, to) })
              }
              disabled={disabled}
            >
              {(id, index) => (
                <Group
                  justify="space-between"
                  gap="xs"
                  wrap="nowrap"
                  align="center"
                >
                  <Text size="sm">{policyName(id)}</Text>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    size="lg"
                    aria-label={t("removePolicy", { name: policyName(id) })}
                    onClick={() =>
                      onChange({
                        policies: draft.policies.filter(
                          (_, at) => at !== index,
                        ),
                      })
                    }
                    disabled={disabled}
                  >
                    <IconTrash size={16} aria-hidden />
                  </ActionIcon>
                </Group>
              )}
            </OrderedList>
          )}
          {policiesIssue && (
            <Text id={policiesErrorId} size="xs" c="red" role="alert">
              {policiesIssue}
            </Text>
          )}
        </Stack>
      </Box>
    </FormSection>
  );
}

export function PermissionsSection({
  draft,
  onChange,
  issues,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");
  const rulesError = issueAt(issues, "permission");

  return (
    <FormSection
      id="permissions"
      title={t("sections.permissions")}
      description={t("permissionsHint")}
    >
      <RulesEditor
        id={fieldAnchorId("permission")}
        label={t("rules")}
        rows={draft.rules}
        onChange={(rules) => onChange({ rules })}
        error={rulesError}
        disabled={disabled}
      />
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <NumberInput
          id={fieldAnchorId("limits.maxSteps")}
          label={t("maxSteps")}
          placeholder={t("serverDefault")}
          value={draft.maxSteps}
          onChange={(value) => onChange({ maxSteps: value })}
          error={issueAt(issues, "limits.maxSteps")}
          allowDecimal={false}
          min={1}
          disabled={disabled}
        />
        <NumberInput
          id={fieldAnchorId("limits.budget.maxTokens")}
          label={t("maxTokens")}
          placeholder={t("serverDefault")}
          value={draft.maxTokens}
          onChange={(value) => onChange({ maxTokens: value })}
          error={issueAt(issues, "limits.budget.maxTokens")}
          allowDecimal={false}
          min={1}
          disabled={disabled}
        />
      </SimpleGrid>
    </FormSection>
  );
}

export function ModelSection({
  draft,
  onChange,
  issues,
  providers,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  providers: Provider.Info[];
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");
  const provider = providers.find((item) => item.id === draft.provider);
  const providerChoices = choices(
    providers,
    draft.provider ? [draft.provider] : [],
  );
  const modelOptions = provider
    ? [...new Set([...provider.models, ...(draft.model ? [draft.model] : [])])]
    : [];

  return (
    <FormSection
      id="model"
      title={t("sections.model")}
      description={t("modelDescription")}
    >
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Select
          id={fieldAnchorId("provider")}
          label={t("provider")}
          description={t("providerHint")}
          placeholder={t("providerPlaceholder")}
          data={providerChoices}
          value={draft.provider ?? null}
          onChange={(value) => {
            const next = value ?? undefined;
            if (next !== draft.provider) {
              onChange({ provider: next, model: undefined });
            }
          }}
          clearable
          searchable
          error={issueAt(issues, "provider")}
          disabled={disabled}
        />
        {provider && (
          <Select
            id={fieldAnchorId("model")}
            label={t("model")}
            description={t("modelHint")}
            placeholder={t("modelPlaceholder", {
              name: provider.models[0] ?? "?",
            })}
            data={modelOptions}
            value={draft.model ?? null}
            onChange={(value) => onChange({ model: value ?? undefined })}
            clearable
            searchable
            error={issueAt(issues, "model")}
            disabled={disabled}
          />
        )}
      </SimpleGrid>
    </FormSection>
  );
}
