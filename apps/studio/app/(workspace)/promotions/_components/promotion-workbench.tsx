"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  NumberInput,
  Select,
  Stack,
  Switch,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import type { AgentRecord } from "@xone/contracts/agent-record";
import type { Promotion } from "@xone/contracts/promotion";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { PromotionSummary } from "@/app/_components/promotion-summary";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";

const TIERS: AgentRecord.RiskTier[] = ["read-only", "assisted", "sensitive"];

/** Where a builder improves a candidate before an Admin decides on it. */
export function PromotionWorkbench({ promotionID }: { promotionID: string }) {
  const t = useTranslations("Promotions");
  const load = useCallback(
    () => client.promotion.get(promotionID),
    [promotionID],
  );
  const resource = useResource(`promotion.get:${promotionID}`, load);
  const promotion = resource.data;
  return (
    <PageContainer variant="form">
      {promotion ? (
        <Stack gap="lg">
          <PageHeader
            title={promotion.name}
            meta={<Text size="sm">{t(`states.${promotion.state}`)}</Text>}
          />
          {promotion.note && <Alert title={t("note")}>{promotion.note}</Alert>}
          {(promotion.state === "pending" || promotion.state === "changes") && (
            <Editor
              key={promotion.revision}
              promotion={promotion}
              reload={resource.reload}
            />
          )}
          <PromotionSummary promotion={promotion} />
        </Stack>
      ) : (
        <LoadState
          error={
            resource.error !== undefined
              ? errorMessage(resource.error)
              : undefined
          }
          onRetry={resource.reload}
        />
      )}
    </PageContainer>
  );
}

function Editor({
  promotion,
  reload,
}: {
  promotion: Promotion.Info;
  reload: () => void;
}) {
  const t = useTranslations("Promotions");
  const { candidate } = promotion;
  const [prompt, setPrompt] = useState(candidate.spec.prompt);
  const [tier, setTier] = useState(candidate.riskTier);
  const [monthly, setMonthly] = useState<number | string>(
    candidate.budget?.monthly ?? "",
  );
  const [tools, setTools] = useState(candidate.spec.tools);
  const [added, setAdded] = useState({ name: "", task: "", contains: "" });
  const [model, setModel] = useState<"agent" | "scripted">("agent");
  const { pending, error, run } = useAction();
  const toolboxIDs = candidate.spec.tools
    .flatMap((ref) => ("toolbox" in ref ? [ref.toolbox] : []))
    .join(",");
  const loadToolboxes = useCallback(
    async () =>
      Promise.all(
        toolboxIDs
          .split(",")
          .filter(Boolean)
          .map((id) => client.toolbox.get(id).catch(() => undefined)),
      ),
    [toolboxIDs],
  );
  const toolboxes =
    useResource(`toolbox.get:${toolboxIDs}`, loadToolboxes).data ?? [];
  const toolbox = (id: string) => toolboxes.find((entry) => entry?.id === id);

  async function apply(action: () => Promise<unknown>) {
    const done = await run(action);
    invalidate("promotion.");
    if (done) reload();
  }

  const save = () =>
    apply(() =>
      client.promotion.update(promotion.id, {
        expectedRevision: promotion.revision,
        prompt,
        tools,
        ...(tier ? { riskTier: tier } : {}),
        budget:
          typeof monthly === "number" ? { ...candidate.budget, monthly } : null,
        cases:
          added.name.trim() && added.task.trim()
            ? [
                ...candidate.cases,
                {
                  name: added.name.trim(),
                  task: added.task.trim(),
                  assertions: [
                    { type: "finished_ok" },
                    ...(added.contains.trim()
                      ? [
                          {
                            type: "answer_contains" as const,
                            text: added.contains.trim(),
                          },
                        ]
                      : []),
                  ],
                },
              ]
            : candidate.cases,
      }),
    );

  /** Asks for the agent to act with its own account on every sign-in the toolbox needs. */
  function ownAccess(index: number, on: boolean) {
    setTools((current) =>
      current.map((ref, position) => {
        if (position !== index || !("toolbox" in ref)) return ref;
        const schemes = toolbox(ref.toolbox)?.spec.auth ?? [];
        const rest = { ...ref, auth: undefined };
        return on
          ? {
              ...rest,
              auth: Object.fromEntries(
                schemes.map((scheme) => [scheme.id, "agent" as const]),
              ),
            }
          : rest;
      }),
    );
  }

  return (
    <Card withBorder padding="md">
      <Stack gap="sm">
        <Textarea
          label={t("instructions")}
          value={prompt}
          autosize
          minRows={4}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <Select
          label={t("tier")}
          data={TIERS.map((value) => ({ value, label: t(`tiers.${value}`) }))}
          value={tier}
          onChange={(value) => setTier(value as AgentRecord.RiskTier | null)}
        />
        <NumberInput
          label={t("budget")}
          min={0}
          value={monthly}
          onChange={setMonthly}
        />
        {tools.map((ref, index) =>
          "toolbox" in ref ? (
            <Switch
              key={ref.toolbox}
              label={t("ownAccess", {
                name: toolbox(ref.toolbox)?.spec.name ?? ref.toolbox,
              })}
              checked={Object.values(ref.auth ?? {}).includes("agent")}
              disabled={!toolbox(ref.toolbox)?.spec.auth?.length}
              onChange={(event) =>
                ownAccess(index, event.currentTarget.checked)
              }
            />
          ) : null,
        )}
        <Text size="sm" fw={500}>
          {t("cases", { count: candidate.cases.length })}
        </Text>
        {candidate.cases.map((entry, index) => (
          <Text key={index} size="sm">
            {entry.name}: {entry.task}
          </Text>
        ))}
        <TextInput
          label={t("caseName")}
          value={added.name}
          onChange={(e) => setAdded({ ...added, name: e.target.value })}
        />
        <Textarea
          label={t("caseTask")}
          value={added.task}
          onChange={(e) => setAdded({ ...added, task: e.target.value })}
        />
        <TextInput
          label={t("caseContains")}
          value={added.contains}
          onChange={(e) => setAdded({ ...added, contains: e.target.value })}
        />
        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}
        <Group justify="space-between" align="flex-end">
          <Button loading={pending} onClick={save}>
            {t("save")}
          </Button>
          <Group gap="xs" align="flex-end">
            <Select
              label={t("model")}
              data={[
                { value: "agent", label: t("models.agent") },
                { value: "scripted", label: t("models.scripted") },
              ]}
              value={model}
              onChange={(value) =>
                setModel(value === "scripted" ? "scripted" : "agent")
              }
              allowDeselect={false}
            />
            <Button
              variant="default"
              loading={pending}
              onClick={() =>
                apply(() => client.promotion.test(promotion.id, { model }))
              }
            >
              {t("runTests")}
            </Button>
          </Group>
        </Group>
      </Stack>
    </Card>
  );
}
