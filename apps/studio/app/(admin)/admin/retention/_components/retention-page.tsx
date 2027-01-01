"use client";

import {
  Alert,
  Button,
  Checkbox,
  Group,
  MultiSelect,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  Title,
} from "@mantine/core";
import { Memory } from "@xone/contracts/memory";
import type { Retention } from "@xone/contracts/retention";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ConfirmModal } from "@/app/_components/confirm-modal";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useResource } from "@/app/_lib/use-request";
import { CLASSES, toDraft, toPolicy, type Draft } from "../_lib/retention-form";
import { LegalHolds } from "./legal-holds";

const COUNTS = [
  "chats",
  "runs",
  "files",
  "memories",
  "tests",
  "heldCopies",
] as const;

export function RetentionPage() {
  const t = useTranslations("Retention");
  const load = useCallback(
    async () => ({
      info: await client.retention.get(),
      agents: await client.agent.list(),
    }),
    [],
  );
  const resource = useResource("retention", load);
  return (
    <PageContainer>
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Text>{t("description")}</Text>
        {resource.data === undefined ? (
          <LoadState
            error={
              resource.error === undefined
                ? undefined
                : errorMessage(resource.error)
            }
            onRetry={resource.reload}
          />
        ) : (
          <>
            <PolicyForm
              key={resource.data.info.revision}
              info={resource.data.info}
              agents={resource.data.agents}
              onSaved={resource.reload}
            />
            <LegalHolds agents={resource.data.agents} />
          </>
        )}
      </Stack>
    </PageContainer>
  );
}

function PolicyForm({
  info,
  agents,
  onSaved,
}: {
  info: Retention.Info;
  agents: readonly { id: string; name: string }[];
  onSaved: () => void;
}) {
  const t = useTranslations("Retention");
  const [draft, setDraft] = useState<Draft>(() => toDraft(info.policy));
  const [preview, setPreview] = useState<Retention.Preview>();
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const policy = toPolicy(draft);
  const rules = draft.memoryRules;

  // A change makes the preview out of date.
  const change = (next: Draft) => {
    setDraft(next);
    setPreview(undefined);
  };
  const changeRules = (patch: Partial<Retention.MemoryRules>) =>
    change({ ...draft, memoryRules: { ...rules, ...patch } });

  const run = async () => {
    if (!policy) return;
    setBusy(true);
    setError(undefined);
    try {
      setPreview(await client.retention.preview({ policy }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!policy || !preview) return false;
    setError(undefined);
    try {
      await client.retention.apply({
        policy,
        asOf: preview.asOf,
        digest: preview.digest,
      });
      onSaved();
      setPreview(undefined);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      setPreview(undefined);
      return true;
    }
  };

  return (
    <Stack gap="md">
      {!info.policy && <Alert color="yellow">{t("notChosen")}</Alert>}
      {info.legacyFileDays !== null && (
        <Alert color="yellow">
          {t("legacyFiles", { number: info.legacyFileDays })}
        </Alert>
      )}
      {CLASSES.map((name) => {
        const period = draft.periods[name];
        return (
          <Group key={name} align="flex-end">
            <Select
              label={t(`classes.${name}`)}
              description={t(`classHints.${name}`)}
              placeholder={t("choose")}
              data={[
                { value: "days", label: t("deleteAfter") },
                { value: "forever", label: t("keep") },
              ]}
              value={period.kind || null}
              onChange={(value) =>
                change({
                  ...draft,
                  periods: {
                    ...draft.periods,
                    [name]: {
                      ...period,
                      kind:
                        value === "days" || value === "forever" ? value : "",
                    },
                  },
                })
              }
              w={320}
            />
            {period.kind === "days" && (
              <NumberInput
                label={t("days")}
                min={1}
                max={36500}
                allowDecimal={false}
                value={period.days}
                onChange={(value) =>
                  change({
                    ...draft,
                    periods: {
                      ...draft.periods,
                      [name]: {
                        ...period,
                        days: typeof value === "number" ? value : "",
                      },
                    },
                  })
                }
                w={140}
              />
            )}
          </Group>
        );
      })}
      <Text size="sm">{t("records")}</Text>
      <NumberInput
        label={t("backupDays")}
        description={t("backupHint")}
        min={0}
        max={36500}
        allowDecimal={false}
        value={draft.backupDays}
        onChange={(value) =>
          change({
            ...draft,
            backupDays: typeof value === "number" ? value : "",
          })
        }
        w={320}
      />

      <Title order={3}>{t("memory.title")}</Title>
      <Text size="sm">{t("memory.description")}</Text>
      <Switch
        label={t("memory.allowed")}
        checked={rules.allowed}
        onChange={(event) =>
          changeRules({ allowed: event.currentTarget.checked })
        }
      />
      <Switch
        label={t("memory.personal")}
        checked={rules.personal}
        onChange={(event) =>
          changeRules({ personal: event.currentTarget.checked })
        }
      />
      <Switch
        label={t("memory.shared")}
        checked={rules.shared}
        onChange={(event) =>
          changeRules({ shared: event.currentTarget.checked })
        }
      />
      <Checkbox.Group
        label={t("memory.kinds")}
        value={rules.kinds}
        onChange={(values) =>
          changeRules({
            kinds: Memory.Kind.options.filter((kind) => values.includes(kind)),
          })
        }
      >
        <Group mt="xs">
          {Memory.Kind.options.map((kind) => (
            <Checkbox
              key={kind}
              value={kind}
              label={t(`memory.kindNames.${kind}`)}
            />
          ))}
        </Group>
      </Checkbox.Group>
      <MultiSelect
        label={t("memory.blocked")}
        data={agents.map((agent) => ({ value: agent.id, label: agent.name }))}
        value={rules.blockedAgentIDs}
        onChange={(blockedAgentIDs) => changeRules({ blockedAgentIDs })}
        searchable
      />

      {error && <Alert color="red">{error}</Alert>}
      {preview && (
        <Alert title={t("preview.title")}>
          <Stack gap={4}>
            {COUNTS.map((name) => (
              <Text key={name} size="sm">
                {t(`preview.${name}`, { count: preview.counts[name] })}
              </Text>
            ))}
            <Text size="sm">{t("preview.held", { count: preview.held })}</Text>
          </Stack>
        </Alert>
      )}
      <Group>
        <Button
          variant="default"
          onClick={() => void run()}
          disabled={!policy}
          loading={busy}
        >
          {t("preview.action")}
        </Button>
        <Button
          color="red"
          onClick={() => setConfirming(true)}
          disabled={!policy || !preview}
        >
          {t("apply")}
        </Button>
      </Group>
      <ConfirmModal
        opened={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={apply}
        title={t("confirm.title")}
        confirmLabel={t("apply")}
      >
        {t("confirm.body")}
      </ConfirmModal>
    </Stack>
  );
}
