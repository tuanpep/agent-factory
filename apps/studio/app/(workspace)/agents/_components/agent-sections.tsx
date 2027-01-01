"use client";

import {
  ActionIcon,
  Box,
  Button,
  Card,
  Group,
  MultiSelect,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { Agent } from "@xone/contracts/agent";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { OrderedList } from "@/app/_components/ordered-list";
import { PromptEditor } from "@/app/_components/prompt-editor";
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
  modelSupport,
  supportedSettings,
  type ModelProvider,
} from "../_lib/agent-form";
import {
  defaultPolicyPin,
  partID,
  replaceRefAt,
  versionRef,
} from "../_lib/part-refs";
import { AssistantReach } from "./assistant-reach";
import { PartRefRow } from "./part-ref-fields";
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
  prompts: Registry.Item[];
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");
  const names = new Map(prompts.map((item) => [item.id, item.name]));
  const nameOf = (id: string) => names.get(id) ?? id;
  const itemFor = (id: string) => prompts.find((item) => item.id === id);
  const options = prompts
    .filter((item) => !draft.prompts.some((ref) => partID(ref) === item.id))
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
              getKey={(ref, index) => `${partID(ref)}:${index}`}
              getLabel={(ref) => nameOf(partID(ref))}
              onMove={(from, to) =>
                onChange({ prompts: moveItem(draft.prompts, from, to) })
              }
              disabled={disabled}
            >
              {(ref, index) => (
                <PartRefRow
                  kind="prompt"
                  partRef={ref}
                  item={itemFor(partID(ref))}
                  name={nameOf(partID(ref))}
                  disabled={disabled}
                  removeLabel={t("removePrompt", {
                    name: nameOf(partID(ref)),
                  })}
                  onChange={(next) =>
                    onChange({
                      prompts: replaceRefAt(draft.prompts, index, next),
                    })
                  }
                  onRemove={() =>
                    onChange({
                      prompts: draft.prompts.filter((_, at) => at !== index),
                    })
                  }
                />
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
      <PromptEditor
        id={fieldAnchorId("prompt")}
        label={t("prompt")}
        value={draft.prompt ?? ""}
        onChange={(prompt) => onChange({ prompt })}
        error={issues.prompt}
        disabled={disabled}
      />
      <Switch
        id={fieldAnchorId("openui")}
        label={t("openui")}
        description={t("openuiHint")}
        checked={draft.openui === true}
        onChange={(event) =>
          onChange({ openui: event.currentTarget.checked || undefined })
        }
        disabled={disabled}
      />
    </FormSection>
  );
}

export function ToolsSection({
  draft,
  onChange,
  issues,
  toolboxes,
  disabled,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  toolboxes: Toolbox.Summary[];
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");
  return (
    <FormSection id="tools" title={t("sections.tools")}>
      <ToolFields
        value={draft.tools}
        onChange={(tools) => onChange({ tools })}
        toolboxes={toolboxes}
        issues={issues}
        disabled={disabled}
      />
      <Switch
        id={fieldAnchorId("taskList")}
        label={t("taskList")}
        description={t("taskListHint")}
        checked={draft.taskList === true}
        onChange={(event) =>
          onChange({ taskList: event.currentTarget.checked || undefined })
        }
        error={issueAt(issues, "taskList")}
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
  items: Registry.Item[];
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
  const skillNames = new Map(skills.map((item) => [item.id, item.name]));
  const skillName = (id: string) => skillNames.get(id) ?? id;
  const itemFor = (id: string) => items.find((item) => item.id === id);
  const skillOptions = skills
    .filter((item) => !draft.skills.some((ref) => partID(ref) === item.id))
    .map((item) => ({ value: item.id, label: item.name }));
  const policyOptions = policyItems
    .filter((item) => !draft.policies.some((ref) => partID(ref) === item.id))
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
  const skillIssue = issueAt(issues, "skills");

  return (
    <FormSection id="references" title={t("sections.references")}>
      <Box id={fieldAnchorId("skills")}>
        <Stack gap="xs">
          <Stack gap={2}>
            <Text size="sm" fw={500}>
              {t("skills")}
            </Text>
            <Text size="xs" c="dimmed">
              {t("skillsHint")}
            </Text>
          </Stack>
          <Select
            aria-label={t("addSkill")}
            placeholder={t("selectSkill")}
            data={skillOptions}
            value={null}
            onChange={(value) => {
              if (value) onChange({ skills: [...draft.skills, value] });
            }}
            searchable
            clearable={false}
            disabled={disabled || skillOptions.length === 0}
          />
          {draft.skills.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("noSkills")}
            </Text>
          ) : (
            <Stack
              gap="xs"
              component="ul"
              aria-label={t("skills")}
              style={{ margin: 0, padding: 0, listStyle: "none" }}
            >
              {draft.skills.map((ref, index) => (
                <Box component="li" key={`${partID(ref)}:${index}`}>
                  <PartRefRow
                    kind="skill"
                    partRef={ref}
                    item={itemFor(partID(ref))}
                    name={skillName(partID(ref))}
                    disabled={disabled}
                    removeLabel={t("removeSkill", {
                      name: skillName(partID(ref)),
                    })}
                    onChange={(next) =>
                      onChange({
                        skills: replaceRefAt(draft.skills, index, next),
                      })
                    }
                    onRemove={() =>
                      onChange({
                        skills: draft.skills.filter((_, at) => at !== index),
                      })
                    }
                  />
                </Box>
              ))}
            </Stack>
          )}
          {skillIssue && (
            <Text size="xs" c="red">
              {skillIssue}
            </Text>
          )}
        </Stack>
      </Box>
      <MultiSelect
        id={fieldAnchorId("guardrails")}
        label={t("guardrails")}
        description={t("guardrailsHint")}
        data={choices(ofKind("guardrail"), draft.guardrails)}
        value={draft.guardrails}
        onChange={(guardrails) => onChange({ guardrails })}
        error={issueAt(issues, "guardrails")}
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
          <AssistantReach name={draft.name} />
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
              if (!value) return;
              const version = defaultPolicyPin(itemFor(value));
              onChange({
                policies: [
                  ...draft.policies,
                  version === undefined
                    ? value
                    : versionRef("policy", value, version),
                ],
              });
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
              getKey={(ref, index) => `${partID(ref)}:${index}`}
              getLabel={(ref) => policyName(partID(ref))}
              onMove={(from, to) =>
                onChange({ policies: moveItem(draft.policies, from, to) })
              }
              disabled={disabled}
            >
              {(ref, index) => (
                <PartRefRow
                  kind="policy"
                  partRef={ref}
                  item={itemFor(partID(ref))}
                  name={policyName(partID(ref))}
                  disabled={disabled}
                  removeLabel={t("removePolicy", {
                    name: policyName(partID(ref)),
                  })}
                  onChange={(next) =>
                    onChange({
                      policies: replaceRefAt(draft.policies, index, next),
                    })
                  }
                  onRemove={() =>
                    onChange({
                      policies: draft.policies.filter((_, at) => at !== index),
                    })
                  }
                />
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
          id={fieldAnchorId("limits.maxDelegations")}
          label={t("maxDelegations")}
          placeholder={t("noLimit")}
          value={draft.maxDelegations}
          onChange={(value) => onChange({ maxDelegations: value })}
          error={issueAt(issues, "limits.maxDelegations")}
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
  basic = false,
}: {
  draft: AgentDraft;
  onChange: Patch;
  issues: Issues;
  providers: ModelProvider[];
  disabled?: boolean;
  /** Only the provider and model, for a new agent. */
  basic?: boolean;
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
  const support = modelSupport(providers, draft.provider, draft.model);
  const efforts = support?.efforts ?? [];
  const setFallback = (
    index: number,
    patch: Partial<AgentDraft["fallbacks"][number]>,
  ) =>
    onChange({
      fallbacks: draft.fallbacks.map((fallback, at) =>
        at === index ? { ...fallback, ...patch } : fallback,
      ),
    });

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
              onChange({
                provider: next,
                model: undefined,
                ...supportedSettings(
                  draft,
                  modelSupport(providers, next, undefined),
                ),
              });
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
            onChange={(value) => {
              const model = value ?? undefined;
              onChange({
                model,
                ...supportedSettings(
                  draft,
                  modelSupport(providers, draft.provider, model),
                ),
              });
            }}
            clearable
            searchable
            error={issueAt(issues, "model")}
            disabled={disabled}
          />
        )}
      </SimpleGrid>
      {!basic && (
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          {(efforts.length > 0 || draft.effort) && (
            <Select
              id={fieldAnchorId("effort")}
              label={t("effort")}
              description={t("effortHint")}
              placeholder={t("modelDefault")}
              data={[
                ...new Set([
                  ...efforts,
                  ...(draft.effort ? [draft.effort] : []),
                ]),
              ].map((value) => ({ value, label: t(`efforts.${value}`) }))}
              value={draft.effort ?? null}
              onChange={(value) =>
                onChange({
                  effort: (value ?? undefined) as AgentDraft["effort"],
                })
              }
              clearable
              error={issueAt(issues, "effort")}
              disabled={disabled}
            />
          )}
          {(support?.thinking === "budget" || draft.thinkingBudget !== "") && (
            <NumberInput
              id={fieldAnchorId("thinkingBudget")}
              label={t("thinkingBudget")}
              description={t("thinkingBudgetHint")}
              placeholder={t("thinkingOff")}
              value={draft.thinkingBudget}
              onChange={(value) => onChange({ thinkingBudget: value })}
              error={issueAt(issues, "thinkingBudget")}
              allowDecimal={false}
              min={1024}
              disabled={disabled}
            />
          )}
          <NumberInput
            id={fieldAnchorId("maxOutputTokens")}
            label={t("maxOutputTokens")}
            description={t("maxOutputTokensHint")}
            placeholder={t("serverDefault")}
            value={draft.maxOutputTokens}
            onChange={(value) => onChange({ maxOutputTokens: value })}
            error={issueAt(issues, "maxOutputTokens")}
            allowDecimal={false}
            min={1}
            max={support?.maxOutputTokens}
            disabled={disabled}
          />
        </SimpleGrid>
      )}
      {!basic && (
        <Stack gap="sm">
          <Group justify="space-between">
            <Box>
              <Text size="sm" fw={500}>
                {t("fallbacks")}
              </Text>
              <Text size="xs" c="dimmed">
                {t("fallbacksHint")}
              </Text>
            </Box>
            <Button
              size="xs"
              variant="light"
              onClick={() =>
                onChange({
                  fallbacks: [...draft.fallbacks, { provider: draft.provider }],
                })
              }
              disabled={disabled || draft.fallbacks.length >= 3}
            >
              {t("addFallback")}
            </Button>
          </Group>
          {draft.fallbacks.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("fallbacksEmpty")}
            </Text>
          ) : (
            draft.fallbacks.map((fallback, index) => {
              const fallbackProvider = providers.find(
                (item) => item.id === fallback.provider,
              );
              const fallbackModels = fallbackProvider
                ? [
                    ...new Set([
                      ...fallbackProvider.models,
                      ...(fallback.model ? [fallback.model] : []),
                    ]),
                  ]
                : [];
              return (
                <Group key={index} align="flex-end" grow>
                  <Select
                    label={t("fallbackProvider", { index: index + 1 })}
                    data={choices(
                      providers,
                      fallback.provider ? [fallback.provider] : [],
                    )}
                    value={fallback.provider ?? null}
                    onChange={(value) =>
                      setFallback(index, {
                        provider: value ?? undefined,
                        model: undefined,
                      })
                    }
                    searchable
                    clearable
                    error={issueAt(issues, `fallbacks.${index}.provider`)}
                    disabled={disabled}
                  />
                  <Select
                    label={t("fallbackModel", { index: index + 1 })}
                    data={fallbackModels}
                    value={fallback.model ?? null}
                    onChange={(value) =>
                      setFallback(index, { model: value ?? undefined })
                    }
                    placeholder={fallbackProvider?.models[0] ?? "?"}
                    searchable
                    clearable
                    error={issueAt(issues, `fallbacks.${index}.model`)}
                    disabled={disabled || !fallbackProvider}
                  />
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    aria-label={t("removeFallback", { index: index + 1 })}
                    onClick={() =>
                      onChange({
                        fallbacks: draft.fallbacks.filter(
                          (_, at) => at !== index,
                        ),
                      })
                    }
                    disabled={disabled}
                  >
                    <IconTrash size={16} />
                  </ActionIcon>
                </Group>
              );
            })
          )}
          {issueAt(issues, "fallbacks") && (
            <Text size="xs" c="red">
              {issueAt(issues, "fallbacks")}
            </Text>
          )}
        </Stack>
      )}
    </FormSection>
  );
}
