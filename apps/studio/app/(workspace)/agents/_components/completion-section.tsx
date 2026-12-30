"use client";

import {
  ActionIcon,
  Button,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import type { Provider } from "@xone/contracts/provider";
import { IconPlus, IconTrash } from "@tabler/icons-react";
import { useTranslations } from "next-intl";

import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { choices, issueAt, type Issues } from "@/app/_lib/issues";
import type { AgentDraft } from "../_lib/agent-form";
import {
  blankCompletion,
  blankJudge,
  type EvidenceDraft,
  type JudgeDraft,
} from "../_lib/completion-form";

/** The rules an answer must meet before it is published, and how many corrections it may get. */
export function CompletionSection({
  draft,
  onChange,
  providers,
  issues,
  disabled,
}: {
  draft: AgentDraft;
  onChange: (patch: Partial<AgentDraft>) => void;
  providers: Provider.Info[];
  issues: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents.completion");
  const completion = draft.completion ?? blankCompletion();
  const { evidence, judge } = completion;
  const update = (patch: Partial<typeof completion>) =>
    onChange({ completion: { ...completion, ...patch } });
  const updateEvidence = (index: number, patch: Partial<EvidenceDraft>) =>
    update({
      evidence: evidence.map((rule, at) =>
        at === index ? { ...rule, ...patch } : rule,
      ),
    });
  const updateJudge = (patch: Partial<JudgeDraft>) =>
    update({ judge: { ...judge!, ...patch } });
  const judgeProvider = providers.find(
    (provider) => provider.id === (judge?.provider ?? draft.provider),
  );
  /** Rules that were turned off stay editable, so an invalid one can still be fixed. */
  const shown = completion.enabled || evidence.length > 0 || Boolean(judge);
  const field = (path: string) => ({
    id: fieldAnchorId(path),
    error: issueAt(issues, path),
    disabled,
  });

  return (
    <FormSection
      id="completion"
      title={t("title")}
      description={t("description")}
    >
      <Switch
        {...field("completion.enabled")}
        label={t("enabled")}
        description={t("enabledHint")}
        checked={completion.enabled}
        onChange={(event) => update({ enabled: event.currentTarget.checked })}
      />
      {shown && (
        <>
          <Select
            {...field("completion.maxCorrections")}
            label={t("maxCorrections")}
            description={t("maxCorrectionsHint")}
            data={["1", "2", "3"]}
            value={String(completion.maxCorrections ?? 1)}
            onChange={(value) => {
              if (value) update({ maxCorrections: Number(value) });
            }}
            allowDeselect={false}
          />

          <Stack gap="xs" id={fieldAnchorId("completion.evidence")}>
            <Group justify="space-between" align="center">
              <Text size="sm" fw={500}>
                {t("evidence")}
              </Text>
              <Button
                type="button"
                size="xs"
                leftSection={<IconPlus size={14} aria-hidden />}
                disabled={disabled || evidence.length >= 20}
                onClick={() =>
                  update({
                    evidence: [...evidence, { type: "citation", value: "" }],
                  })
                }
              >
                {t("addEvidence")}
              </Button>
            </Group>
            {issues["completion.evidence"] && (
              <Text size="sm" c="red" role="alert">
                {issues["completion.evidence"]}
              </Text>
            )}
            {evidence.length === 0 && (
              <Text size="sm" c="dimmed">
                {t("noEvidence")}
              </Text>
            )}
            {evidence.map((rule, index) => {
              const name = String(index + 1);
              const path = `completion.evidence.${index}`;
              const tool = rule.type === "tool";
              return (
                <Group key={index} align="flex-start" wrap="nowrap">
                  <SimpleGrid cols={{ base: 1, sm: 2 }} flex={1}>
                    <Select
                      label={t("evidenceType", { name })}
                      data={[
                        { value: "citation", label: t("types.citation") },
                        { value: "tool", label: t("types.tool") },
                      ]}
                      value={rule.type}
                      onChange={(value) => {
                        if (value)
                          updateEvidence(index, {
                            type: value as EvidenceDraft["type"],
                            value: "",
                          });
                      }}
                      allowDeselect={false}
                      disabled={disabled}
                    />
                    <TextInput
                      {...field(`${path}.${tool ? "tool" : "document"}`)}
                      label={t(tool ? "toolName" : "document", { name })}
                      placeholder={tool ? undefined : t("anyDocument")}
                      required={tool}
                      value={rule.value}
                      onChange={(event) =>
                        updateEvidence(index, {
                          value: event.currentTarget.value,
                        })
                      }
                    />
                  </SimpleGrid>
                  <ActionIcon
                    variant="subtle"
                    color="red"
                    size="lg"
                    mt={24}
                    aria-label={t("removeEvidence", { name })}
                    disabled={disabled}
                    onClick={() =>
                      update({
                        evidence: evidence.filter((_, at) => at !== index),
                      })
                    }
                  >
                    <IconTrash size={16} aria-hidden />
                  </ActionIcon>
                </Group>
              );
            })}
          </Stack>

          <Switch
            label={t("judge.enabled")}
            description={t("judge.enabledHint")}
            checked={Boolean(judge)}
            disabled={disabled}
            onChange={(event) =>
              update({
                judge: event.currentTarget.checked ? blankJudge() : undefined,
              })
            }
          />
          {judge && (
            <Stack gap="xs" id={fieldAnchorId("completion.judge")}>
              <Textarea
                {...field("completion.judge.rubric.text")}
                label={t("judge.rubric")}
                value={judge.rubric}
                onChange={(event) =>
                  updateJudge({ rubric: event.currentTarget.value })
                }
                autosize
                minRows={3}
                required
              />
              <SimpleGrid cols={{ base: 1, sm: 2 }}>
                <NumberInput
                  {...field("completion.judge.rubric.version")}
                  label={t("judge.version")}
                  description={t("judge.versionHint")}
                  value={judge.rubricVersion}
                  onChange={(rubricVersion) => updateJudge({ rubricVersion })}
                  min={1}
                  allowDecimal={false}
                />
                <NumberInput
                  {...field("completion.judge.threshold")}
                  label={t("judge.threshold")}
                  description={t("judge.thresholdHint")}
                  value={judge.threshold}
                  onChange={(threshold) => updateJudge({ threshold })}
                  min={0}
                  max={1}
                  step={0.05}
                />
                <NumberInput
                  {...field("completion.judge.maxCost")}
                  label={t("judge.maxCost")}
                  description={t("judge.maxCostHint")}
                  value={judge.maxCost}
                  onChange={(maxCost) => updateJudge({ maxCost })}
                  min={0}
                  step={0.01}
                />
                <NumberInput
                  {...field("completion.judge.timeoutSeconds")}
                  label={t("judge.timeout")}
                  description={t("judge.timeoutHint")}
                  value={judge.timeoutSeconds}
                  onChange={(timeoutSeconds) => updateJudge({ timeoutSeconds })}
                  min={1}
                  max={300}
                  allowDecimal={false}
                />
                <Select
                  {...field("completion.judge.provider")}
                  label={t("judge.provider")}
                  placeholder={t("judge.agentProvider")}
                  data={choices(
                    providers,
                    judge.provider ? [judge.provider] : [],
                  )}
                  value={judge.provider ?? null}
                  onChange={(value) =>
                    updateJudge({
                      provider: value ?? undefined,
                      model: undefined,
                    })
                  }
                  clearable
                />
                <Select
                  {...field("completion.judge.model")}
                  label={t("judge.model")}
                  placeholder={t("judge.defaultModel")}
                  data={[
                    ...new Set([
                      ...(judgeProvider?.models ?? []),
                      ...(judge.model ? [judge.model] : []),
                    ]),
                  ]}
                  value={judge.model ?? null}
                  onChange={(value) =>
                    updateJudge({ model: value ?? undefined })
                  }
                  clearable
                />
              </SimpleGrid>
            </Stack>
          )}
        </>
      )}
    </FormSection>
  );
}
