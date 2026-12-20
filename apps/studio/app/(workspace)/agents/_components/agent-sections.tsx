"use client";

import {
  ActionIcon,
  Box,
  Card,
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
import {
  moveItem,
  subagentAgentID,
  subagentLabel,
  subagentMode,
  subagentRef,
  subagentVersion,
  type AgentDraft,
  type SubagentMode,
} from "../_lib/agent-form";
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
          {issueAt(issues, "prompts") && (
            <Text size="xs" c="red">
              {issueAt(issues, "prompts")}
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
    <FormSection id="tools" title={t("sections.tools")}>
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
  const subagentName = (id: string) =>
    subagentItems.find((spec) => spec.id === id)?.name ?? id;
  const availableSubagents = choices(
    subagentItems,
    draft.subagents.map(subagentAgentID),
  ).filter(
    (choice) =>
      !draft.subagents.some((ref) => subagentAgentID(ref) === choice.value),
  );
  const subagentsIssue = issueAt(issues, "subagents");
  const policiesIssue = issueAt(issues, "policies");

  return (
    <FormSection id="references" title={t("sections.references")}>
      <MultiSelect
        id={fieldAnchorId("skills")}
        label={t("skills")}
        data={choices(skills, draft.skills)}
        value={draft.skills}
        onChange={(skills) => onChange({ skills })}
        error={issueAt(issues, "skills")}
        searchable
        disabled={disabled}
      />
      <Box id={fieldAnchorId("subagents")}>
        <Stack gap="xs">
          <Stack gap={2}>
            <Text size="sm" fw={500}>
              {t("subagents")}
            </Text>
            <Text size="xs" c="dimmed">
              {t("subagentsHint")}
            </Text>
          </Stack>
          <Select
            aria-label={t("addSubagent")}
            placeholder={t("selectSubagent")}
            data={availableSubagents}
            value={null}
            onChange={(value) => {
              if (value) onChange({ subagents: [...draft.subagents, value] });
            }}
            searchable
            clearable={false}
            disabled={disabled || availableSubagents.length === 0}
            comboboxProps={{ withinPortal: false }}
          />
          {draft.subagents.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("noSubagents")}
            </Text>
          ) : (
            <Stack gap="sm">
              {draft.subagents.map((ref, index) => {
                const agentID = subagentAgentID(ref);
                const name = subagentName(agentID);
                const mode = subagentMode(ref);
                const updateRef = (next: (typeof draft.subagents)[number]) =>
                  onChange({
                    subagents: draft.subagents.map((item, at) =>
                      at === index ? next : item,
                    ),
                  });
                return (
                  <Card
                    key={`${agentID}:${index}`}
                    withBorder
                    padding="sm"
                    radius="sm"
                  >
                    <Stack gap="xs">
                      <Group justify="space-between" gap="xs" wrap="nowrap">
                        <Text size="sm" fw={500}>
                          {name}
                        </Text>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          size="lg"
                          aria-label={t("removeSubagent", { name })}
                          onClick={() =>
                            onChange({
                              subagents: draft.subagents.filter(
                                (_, at) => at !== index,
                              ),
                            })
                          }
                          disabled={disabled}
                        >
                          <IconTrash size={16} aria-hidden />
                        </ActionIcon>
                      </Group>
                      <SimpleGrid cols={{ base: 1, sm: 2 }}>
                        <Select
                          label={t("subagentModeFor", { name })}
                          data={[
                            {
                              value: "label",
                              label: t("subagentModes.label"),
                            },
                            {
                              value: "version",
                              label: t("subagentModes.version"),
                            },
                          ]}
                          value={mode}
                          onChange={(value) => {
                            if (!value) return;
                            const nextMode = value as SubagentMode;
                            const target =
                              nextMode === "version"
                                ? (subagentVersion(ref) ?? 1)
                                : subagentLabel(ref);
                            updateRef(subagentRef(agentID, nextMode, target));
                          }}
                          allowDeselect={false}
                          clearable={false}
                          disabled={disabled}
                          comboboxProps={{ withinPortal: false }}
                        />
                        {mode === "version" ? (
                          <NumberInput
                            label={t("subagentVersionFor", { name })}
                            value={subagentVersion(ref) ?? ""}
                            onChange={(value) =>
                              updateRef(
                                subagentRef(
                                  agentID,
                                  "version",
                                  typeof value === "number"
                                    ? value
                                    : Number(value) || 1,
                                ),
                              )
                            }
                            min={1}
                            step={1}
                            allowDecimal={false}
                            disabled={disabled}
                          />
                        ) : (
                          <TextInput
                            label={t("subagentLabelFor", { name })}
                            value={subagentLabel(ref)}
                            onChange={(event) =>
                              updateRef(
                                subagentRef(
                                  agentID,
                                  "label",
                                  event.currentTarget.value,
                                ),
                              )
                            }
                            disabled={disabled}
                          />
                        )}
                      </SimpleGrid>
                    </Stack>
                  </Card>
                );
              })}
            </Stack>
          )}
          {subagentsIssue && (
            <Text size="xs" c="red">
              {subagentsIssue}
            </Text>
          )}
        </Stack>
      </Box>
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
            <Text size="xs" c="red">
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
      <SimpleGrid cols={{ base: 1, sm: 3 }}>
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
        <NumberInput
          id={fieldAnchorId("limits.budget.maxCost")}
          label={t("maxCost")}
          placeholder={t("serverDefault")}
          value={draft.maxCost}
          onChange={(value) => onChange({ maxCost: value })}
          error={issueAt(issues, "limits.budget.maxCost")}
          allowDecimal
          min={0}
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
    <FormSection id="model" title={t("sections.model")}>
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
