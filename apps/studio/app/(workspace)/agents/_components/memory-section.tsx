"use client";

import {
  ActionIcon,
  Alert,
  Button,
  Group,
  NumberInput,
  Paper,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { Memory } from "@xone/contracts/memory";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import type { Retention } from "@xone/contracts/retention";
import { useEffect, useState } from "react";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { issueAt, type Issues } from "@/app/_lib/issues";
import {
  blankTopic,
  removeTopic,
  updateTopic,
  withExtraction,
  withRecall,
} from "../_lib/memory-form";
import type { AgentDraft } from "../_lib/agent-form";

type Patch = (patch: Partial<AgentDraft>) => void;

/** The administrator's rule that applies over this agent's memory settings. */
function MemoryRuleNotice() {
  const t = useTranslations("Agents.memory");
  const [rule, setRule] = useState<Retention.MemoryRule>();
  useEffect(() => {
    // The settings can be edited without it; the server applies the rule either way.
    void client.retention
      .memoryRule()
      .then(setRule)
      .catch(() => undefined);
  }, []);
  if (!rule) return null;
  const { rules, period } = rule;
  return (
    <Alert color={period ? "blue" : "yellow"}>
      <Stack gap={2}>
        {!rules.allowed && <Text size="sm">{t("ruleOff")}</Text>}
        {period?.kind === "days" && (
          <Text size="sm">{t("rulePeriod", { number: period.days })}</Text>
        )}
        {!period && <Text size="sm">{t("ruleNoPeriod")}</Text>}
        {rules.blockedAgentIDs.length > 0 && (
          <Text size="sm">
            {t("ruleBlocked", { count: rules.blockedAgentIDs.length })}
          </Text>
        )}
        <Text size="sm">{t("ruleLimits")}</Text>
      </Stack>
    </Alert>
  );
}

/** Per-agent memory scope, shared access, recall budget and background extraction topics. */
export function MemorySettingsSection({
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
  const t = useTranslations("Agents.memory");
  const memory = draft.memory;
  const extraction = memory.extraction ?? Memory.DEFAULT_EXTRACTION;
  const recall = memory.recall ?? Memory.DEFAULT_RECALL;
  const update = (next: Memory.Settings) => onChange({ memory: next });
  const topics = extraction.topics;

  return (
    <FormSection id="memory" title={t("title")} description={t("description")}>
      <MemoryRuleNotice />
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Select
          id={fieldAnchorId("memory.scope")}
          label={t("scope")}
          description={t("scopeHint")}
          data={Memory.Scope.options.map((value) => ({
            value,
            label: t(`scopes.${value}`),
          }))}
          value={memory.scope}
          onChange={(value) => {
            if (value) update({ ...memory, scope: Memory.Scope.parse(value) });
          }}
          allowDeselect={false}
          error={issueAt(issues, "memory.scope")}
          disabled={disabled}
        />
        <Select
          id={fieldAnchorId("memory.shared.access")}
          label={t("sharedAccess")}
          description={t("sharedAccessHint")}
          data={Memory.SharedAccess.options.map((value) => ({
            value,
            label: t(`sharedAccessValues.${value}`),
          }))}
          value={memory.shared.access}
          onChange={(value) => {
            if (value)
              update({
                ...memory,
                shared: { access: Memory.SharedAccess.parse(value) },
              });
          }}
          allowDeselect={false}
          error={issueAt(issues, "memory.shared.access")}
          disabled={disabled}
        />
      </SimpleGrid>
      <Switch
        id={fieldAnchorId("memory.readOnly")}
        label={t("readOnly")}
        description={t("readOnlyHint")}
        checked={memory.readOnly ?? false}
        onChange={(event) =>
          update({ ...memory, readOnly: event.currentTarget.checked })
        }
        error={issueAt(issues, "memory.readOnly")}
        disabled={disabled}
      />
      <Stack gap="xs">
        <Text size="sm" fw={500}>
          {t("recall.title")}
        </Text>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <NumberInput
            id={fieldAnchorId("memory.recall.budgetChars")}
            label={t("recall.budget")}
            description={t("recall.budgetHint")}
            placeholder={t("recall.defaultBudget")}
            value={recall.budgetChars ?? ""}
            onChange={(value) =>
              update(withRecall(memory, { budgetChars: value }))
            }
            min={1}
            max={100_000}
            allowDecimal={false}
            error={issueAt(issues, "memory.recall.budgetChars")}
            disabled={disabled}
          />
          <Select
            id={fieldAnchorId("memory.recall.mode")}
            label={t("recall.mode")}
            data={Memory.RecallMode.options.map((value) => ({
              value,
              label: t(`recall.modes.${value}`),
            }))}
            value={recall.mode}
            onChange={(value) => {
              if (value)
                update(
                  withRecall(memory, { mode: Memory.RecallMode.parse(value) }),
                );
            }}
            allowDeselect={false}
            error={issueAt(issues, "memory.recall.mode")}
            disabled={disabled}
          />
        </SimpleGrid>
      </Stack>
      <Stack gap="xs">
        <Text size="sm" fw={500}>
          {t("extraction.title")}
        </Text>
        <Switch
          id={fieldAnchorId("memory.extraction.enabled")}
          label={t("extraction.enabled")}
          description={t("extraction.enabledHint")}
          checked={extraction.enabled}
          onChange={(event) =>
            update(
              withExtraction(memory, { enabled: event.currentTarget.checked }),
            )
          }
          error={issueAt(issues, "memory.extraction.enabled")}
          disabled={disabled}
        />
        <Switch
          label={t("extraction.consolidate")}
          description={t("extraction.consolidateHint")}
          checked={extraction.consolidate}
          onChange={(event) =>
            update(
              withExtraction(memory, {
                consolidate: event.currentTarget.checked,
              }),
            )
          }
          error={issueAt(issues, "memory.extraction.consolidate")}
          disabled={disabled}
        />
        <Group justify="space-between" align="center" gap="xs">
          <Text size="sm" fw={500}>
            {t("topics.title")}
          </Text>
          <Button
            type="button"
            size="xs"
            variant="default"
            leftSection={<IconPlus size={14} aria-hidden />}
            disabled={disabled || topics.length >= 20}
            onClick={() =>
              update(
                withExtraction(memory, { topics: [...topics, blankTopic()] }),
              )
            }
          >
            {t("topics.add")}
          </Button>
        </Group>
        {issueAt(issues, "memory.extraction.topics") && (
          <Text size="xs" c="red">
            {issueAt(issues, "memory.extraction.topics")}
          </Text>
        )}
        {topics.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("topics.empty")}
          </Text>
        ) : (
          topics.map((topic, index) => {
            const prefix = `memory.extraction.topics.${index}`;
            return (
              <Paper
                key={index}
                withBorder
                p="sm"
                role="group"
                aria-label={
                  topic.label || t("topics.item", { count: index + 1 })
                }
              >
                <Stack gap="sm">
                  <Group justify="space-between" align="center" gap="xs">
                    <Text size="sm" fw={600}>
                      {topic.label || t("topics.item", { count: index + 1 })}
                    </Text>
                    <ActionIcon
                      variant="subtle"
                      color="red"
                      aria-label={t("topics.remove", {
                        name:
                          topic.label || t("topics.item", { count: index + 1 }),
                      })}
                      disabled={disabled}
                      onClick={() =>
                        update(
                          withExtraction(memory, {
                            topics: removeTopic(topics, index),
                          }),
                        )
                      }
                    >
                      <IconTrash size={16} aria-hidden />
                    </ActionIcon>
                  </Group>
                  <SimpleGrid cols={{ base: 1, sm: 2 }}>
                    <TextInput
                      id={fieldAnchorId(`${prefix}.label`)}
                      label={t("topics.label")}
                      value={topic.label}
                      onChange={(event) =>
                        update(
                          withExtraction(memory, {
                            topics: updateTopic(topics, index, {
                              label: event.currentTarget.value,
                            }),
                          }),
                        )
                      }
                      error={issueAt(issues, `${prefix}.label`)}
                      disabled={disabled}
                    />
                    <Select
                      id={fieldAnchorId(`${prefix}.kind`)}
                      label={t("topics.kind")}
                      data={Memory.Kind.options.map((value) => ({
                        value,
                        label: t(`kinds.${value}`),
                      }))}
                      value={topic.kind}
                      onChange={(value) => {
                        if (value)
                          update(
                            withExtraction(memory, {
                              topics: updateTopic(topics, index, {
                                kind: Memory.Kind.parse(value),
                              }),
                            }),
                          );
                      }}
                      allowDeselect={false}
                      error={issueAt(issues, `${prefix}.kind`)}
                      disabled={disabled}
                    />
                  </SimpleGrid>
                  <Textarea
                    id={fieldAnchorId(`${prefix}.instructions`)}
                    label={t("topics.instructions")}
                    value={topic.instructions}
                    onChange={(event) =>
                      update(
                        withExtraction(memory, {
                          topics: updateTopic(topics, index, {
                            instructions: event.currentTarget.value,
                          }),
                        }),
                      )
                    }
                    error={issueAt(issues, `${prefix}.instructions`)}
                    autosize
                    minRows={2}
                    disabled={disabled}
                  />
                  <TagsInput
                    id={fieldAnchorId(`${prefix}.examples`)}
                    label={t("topics.examples")}
                    description={t("topics.examplesHint")}
                    value={topic.examples ?? []}
                    onChange={(examples) =>
                      update(
                        withExtraction(memory, {
                          topics: updateTopic(topics, index, {
                            examples: examples
                              .map((example) => example.trim())
                              .filter(Boolean),
                          }),
                        }),
                      )
                    }
                    error={issueAt(issues, `${prefix}.examples`)}
                    disabled={disabled}
                  />
                </Stack>
              </Paper>
            );
          })
        )}
      </Stack>
    </FormSection>
  );
}
