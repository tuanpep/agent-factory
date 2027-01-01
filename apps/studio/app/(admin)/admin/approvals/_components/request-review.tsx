"use client";

import {
  Alert,
  Button,
  Group,
  List,
  Modal,
  NumberInput,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import type { AgentRecord } from "@xone/contracts/agent-record";
import type { Approval } from "@xone/contracts/approval";
import type { JobRequest } from "@xone/contracts/job-request";
import type { Promotion } from "@xone/contracts/promotion";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";

import { ApprovalBlockNote } from "@/app/_components/approval-block";
import { LoadState } from "@/app/_components/load-state";
import { PromotionSummary } from "@/app/_components/promotion-summary";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { useAction, useResource } from "@/app/_lib/use-request";

const TIERS: AgentRecord.RiskTier[] = ["read-only", "assisted", "sensitive"];

/** The decision on a promotion or a request for a new agent, with everything it is decided on. */
export function RequestReview({
  item,
  onClose,
  onDecided,
}: {
  item: Approval.Item | undefined;
  onClose: () => void;
  onDecided: (
    item: Approval.Item,
    action: "approve" | "changes" | "reject",
  ) => void;
}) {
  const t = useTranslations("RequestReview");
  return (
    <Modal
      opened={item !== undefined}
      onClose={onClose}
      title={item?.subjectName}
      size="xl"
    >
      {item?.kind === "promotion" && (
        <PromotionDecision key={item.id} item={item} onDecided={onDecided} />
      )}
      {item?.kind === "hiring" && (
        <HiringDecision key={item.id} item={item} onDecided={onDecided} />
      )}
      {item === undefined && <Text>{t("none")}</Text>}
    </Modal>
  );
}

type DecisionProps = {
  item: Approval.Item;
  onDecided: (
    item: Approval.Item,
    action: "approve" | "changes" | "reject",
  ) => void;
};

function usePeople() {
  const load = useCallback(() => client.agent.recordPeople(), []);
  return (useResource("agent.recordPeople", load).data ?? []).map((person) => ({
    value: person.id,
    label: person.name,
  }));
}

function PromotionDecision(props: DecisionProps) {
  const load = useCallback(
    () => client.promotion.get(props.item.id),
    [props.item.id],
  );
  const resource = useResource(`promotion.get:${props.item.id}`, load);
  if (!resource.data)
    return (
      <LoadState
        error={
          resource.error !== undefined
            ? errorMessage(resource.error)
            : undefined
        }
        onRetry={resource.reload}
      />
    );
  return (
    <PromotionForm
      key={resource.data.revision}
      {...props}
      promotion={resource.data}
      reload={resource.reload}
    />
  );
}

function PromotionForm({
  item,
  onDecided,
  promotion,
  reload,
}: DecisionProps & { promotion: Promotion.Info; reload: () => void }) {
  const t = useTranslations("RequestReview");
  const people = usePeople();
  const [name, setName] = useState(promotion.name);
  const [ownerID, setOwner] = useState<string>(promotion.ownerID);
  const [backupID, setBackup] = useState<string | null>(
    promotion.backupOwnerID,
  );
  const [tier, setTier] = useState(promotion.candidate.riskTier ?? "read-only");
  const [monthly, setMonthly] = useState<number | string>(
    promotion.candidate.budget?.monthly ?? "",
  );
  const [review, setReview] = useState("");
  const [note, setNote] = useState("");
  const { pending, error, run } = useAction();
  const open = promotion.state === "pending" || promotion.state === "changes";

  async function decide(decision: "approve" | "changes" | "reject") {
    const done = await run(() =>
      client.promotion.decide(promotion.id, {
        decision,
        expectedRevision: promotion.revision,
        ...(note.trim() ? { note: note.trim() } : {}),
        ...(decision === "approve"
          ? {
              name: name.trim(),
              ownerID: ownerID as Promotion.Info["ownerID"],
              backupOwnerID: backupID as Promotion.Info["backupOwnerID"],
              riskTier: tier,
              budget: typeof monthly === "number" ? { monthly } : null,
              reviewDue: review
                ? new Date(`${review}T00:00:00Z`).toISOString()
                : null,
            }
          : {}),
      }),
    );
    if (done) return onDecided(item, decision);
    reload();
  }

  return (
    <Stack gap="md">
      <PromotionSummary promotion={promotion} />
      {open && (
        <>
          <TextInput
            label={t("name")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
          <Select
            label={t("owner")}
            data={people}
            value={ownerID}
            onChange={(value) => value && setOwner(value)}
            searchable
          />
          <Select
            label={t("backup")}
            data={people}
            value={backupID}
            onChange={setBackup}
            searchable
            clearable
          />
          <Select
            label={t("tier")}
            data={TIERS.map((value) => ({ value, label: t(`tiers.${value}`) }))}
            value={tier}
            onChange={(value) =>
              value && setTier(value as AgentRecord.RiskTier)
            }
            allowDeselect={false}
          />
          <NumberInput
            label={t("budget")}
            min={0}
            value={monthly}
            onChange={setMonthly}
          />
          <TextInput
            type="date"
            label={t("reviewDue")}
            value={review}
            onChange={(event) => setReview(event.target.value)}
          />
          <Textarea
            label={t("message")}
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
          {!promotion.ready && <Alert color="yellow">{t("notReady")}</Alert>}
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          <ApprovalBlockNote reason={item.blocked} />
          <Group justify="flex-end">
            <Button
              variant="default"
              color="red"
              disabled={!note.trim() || pending}
              onClick={() => decide("reject")}
            >
              {t("reject")}
            </Button>
            <Button
              variant="default"
              disabled={!note.trim() || pending}
              onClick={() => decide("changes")}
            >
              {t("askChanges")}
            </Button>
            <Button
              loading={pending}
              disabled={item.blocked !== undefined || !promotion.ready}
              onClick={() => decide("approve")}
            >
              {t("approve")}
            </Button>
          </Group>
        </>
      )}
    </Stack>
  );
}

function HiringDecision({ item, onDecided }: DecisionProps) {
  const t = useTranslations("RequestReview");
  const load = useCallback(() => client.jobRequest.get(item.id), [item.id]);
  const resource = useResource(`jobRequest.get:${item.id}`, load);
  const people = usePeople();
  const [tier, setTier] = useState<AgentRecord.RiskTier>("read-only");
  const [builderID, setBuilder] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const { pending, error, run } = useAction();
  const request: JobRequest.Info | undefined = resource.data;
  if (!request)
    return (
      <LoadState
        error={
          resource.error !== undefined
            ? errorMessage(resource.error)
            : undefined
        }
        onRetry={resource.reload}
      />
    );

  async function decide(decision: "approve" | "reject") {
    const done = await run(() =>
      decision === "approve"
        ? client.approval.approve(item.id, {
            riskTier: tier,
            ...(builderID
              ? {
                  builderID: builderID as NonNullable<
                    Approval.DecideInput["builderID"]
                  >,
                }
              : {}),
            ...(note.trim() ? { note: note.trim() } : {}),
          })
        : client.approval.reject(item.id, { note: note.trim() }),
    );
    if (done) onDecided(item, decision);
  }

  const { description } = request;
  const lists = [
    ["inScope", description.inScope],
    ["outOfScope", description.outOfScope],
    ["systems", description.systems],
    ["measures", description.measures],
  ] as const;
  return (
    <Stack gap="sm">
      <Text size="sm">{description.purpose}</Text>
      {lists.map(([key, values]) => (
        <Stack key={key} gap={2}>
          <Text size="sm" fw={500}>
            {t(key)}
          </Text>
          <List size="sm">
            {values.map((value, index) => (
              <List.Item key={index}>{value}</List.Item>
            ))}
          </List>
        </Stack>
      ))}
      <Text size="sm">{t("limits", { value: description.limits })}</Text>
      <Text size="sm">{t("contact", { name: request.contactName })}</Text>
      <Text size="sm">{t("requester", { name: request.requesterName })}</Text>
      {request.state === "pending" && (
        <>
          <Select
            label={t("tier")}
            description={t("tierHelp")}
            data={TIERS.map((value) => ({ value, label: t(`tiers.${value}`) }))}
            value={tier}
            onChange={(value) =>
              value && setTier(value as AgentRecord.RiskTier)
            }
            allowDeselect={false}
          />
          <Select
            label={t("builder")}
            data={people}
            value={builderID}
            onChange={setBuilder}
            searchable
            clearable
          />
          <Textarea
            label={t("message")}
            value={note}
            maxLength={500}
            onChange={(event) => setNote(event.target.value)}
          />
          {error && (
            <Alert color="red" role="alert">
              {error}
            </Alert>
          )}
          <ApprovalBlockNote reason={item.blocked} />
          <Group justify="flex-end">
            <Button
              variant="default"
              color="red"
              disabled={!note.trim() || pending}
              onClick={() => decide("reject")}
            >
              {t("reject")}
            </Button>
            <Button
              loading={pending}
              disabled={item.blocked !== undefined}
              onClick={() => decide("approve")}
            >
              {t("approve")}
            </Button>
          </Group>
        </>
      )}
    </Stack>
  );
}
