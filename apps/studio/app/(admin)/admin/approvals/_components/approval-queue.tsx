"use client";

import { Button, Group, Select, Stack, Text, Textarea } from "@mantine/core";
import { PageHeader } from "@xone/ui/components/page-header";
import type { Approval } from "@xone/contracts/approval";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState } from "react";

import { ApprovalBlockNote } from "@/app/_components/approval-block";
import { ConfirmModal } from "@/app/_components/confirm-modal";
import { DataTable, type DataTableColumn } from "@/app/_components/data-table";
import { EmptyState } from "@/app/_components/empty-state";
import { PageContainer } from "@/app/_components/page-container";
import { StatusBadge } from "@/app/_components/status-badge";
import { client } from "@/app/_lib/client";
import { errorMessage } from "@/app/_lib/errors";
import { withQuery } from "@/app/_lib/list-search";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  APPROVAL_STATES,
  DEFAULT_APPROVAL_FILTER,
  approvalQueueQuery,
  isApprovalFilter,
  parseApprovalFilter,
  subjectHref,
  toApprovalSearch,
  type ApprovalFilter,
} from "../_lib/queue";
import { RequestReview } from "./request-review";

function formatDate(value: string, locale: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

type Decision = { item: Approval.Item; action: "approve" | "reject" };

/** One Admin queue for agent releases, toolbox reviews and library changes. */
export function ApprovalQueue() {
  const t = useTranslations("Approvals");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchString = searchParams.toString();
  const filter = useMemo(
    () => parseApprovalFilter(new URLSearchParams(searchString)),
    [searchString],
  );
  const [decision, setDecision] = useState<Decision>();
  const [note, setNote] = useState("");
  const [reviewing, setReviewing] = useState<Approval.Item>();
  const [notice, setNotice] = useState<string>();
  const { pending, runDetailed } = useAction();

  const loadQueue = useCallback(
    () => client.approval.list(approvalQueueQuery(filter)),
    [filter],
  );
  const queue = useResource(`approval.list:${filter}`, loadQueue);

  function updateFilter(next: ApprovalFilter) {
    if (next === filter) return;
    router.replace(withQuery(pathname, toApprovalSearch(next)), {
      scroll: false,
    });
  }

  async function confirm() {
    if (!decision) return false;
    const input = note.trim() ? { note: note.trim() } : {};
    const result = await runDetailed(() =>
      decision.action === "approve"
        ? client.approval.approve(decision.item.id, input)
        : client.approval.reject(decision.item.id, input),
    );
    if ("failure" in result) return false;
    setNotice(
      t(
        decision.action === "approve" ? "notices.approved" : "notices.rejected",
        {
          name: decision.item.subjectName,
        },
      ),
    );
    setDecision(undefined);
    setNote("");
    invalidate("approval.list");
    queue.reload();
    return true;
  }

  const rows = queue.data ?? [];
  const loading = queue.data === undefined && queue.error === undefined;
  const loadError =
    queue.error !== undefined ? errorMessage(queue.error) : undefined;

  const columns: DataTableColumn<Approval.Item>[] = [
    {
      key: "subject",
      header: t("table.columns.subject"),
      render: (item) => (
        <Stack gap={2}>
          <Text component={Link} href={subjectHref(item)} size="sm" fw={500}>
            {item.subjectName}
          </Text>
          <Text size="xs" c="dimmed">
            {t(`kinds.${item.kind}`)}
          </Text>
        </Stack>
      ),
    },
    {
      key: "version",
      header: t("table.columns.version"),
      render: (item) => (
        <Stack gap={2}>
          <Text size="sm">{t("version", { version: item.version })}</Text>
          {item.beforeGovernance && (
            <Text size="xs" c="dimmed">
              {t("beforeGovernance")}
            </Text>
          )}
        </Stack>
      ),
    },
    {
      key: "submitter",
      header: t("table.columns.submitter"),
      render: (item) => <Text size="sm">{item.submitterName}</Text>,
    },
    {
      key: "submitted",
      header: t("table.columns.submitted"),
      render: (item) => (
        <Text size="sm" component="time" dateTime={item.createdAt}>
          {formatDate(item.createdAt, locale)}
        </Text>
      ),
    },
    {
      key: "state",
      header: t("table.columns.state"),
      render: (item) => <StatusBadge kind="toolboxReview" value={item.state} />,
    },
    {
      key: "actions",
      header: t("table.columns.actions"),
      align: "right",
      render: (item) =>
        item.kind === "promotion" || item.kind === "hiring" ? (
          <Button
            type="button"
            size="xs"
            variant={item.state === "pending" ? "filled" : "default"}
            aria-label={t("reviewLabel", { name: item.subjectName })}
            onClick={() => {
              setNotice(undefined);
              setReviewing(item);
            }}
          >
            {t("review")}
          </Button>
        ) : item.state === "pending" ? (
          <Stack gap={2} align="flex-end">
            <Group gap="xs" justify="flex-end" wrap="nowrap">
              <Button
                type="button"
                size="xs"
                disabled={item.blocked !== undefined}
                aria-label={t("approveLabel", { name: item.subjectName })}
                onClick={() => {
                  setNotice(undefined);
                  setNote("");
                  setDecision({ item, action: "approve" });
                }}
              >
                {t("approve")}
              </Button>
              <Button
                type="button"
                size="xs"
                variant="default"
                aria-label={t("rejectLabel", { name: item.subjectName })}
                onClick={() => {
                  setNotice(undefined);
                  setNote("");
                  setDecision({ item, action: "reject" });
                }}
              >
                {t("reject")}
              </Button>
            </Group>
            <ApprovalBlockNote reason={item.blocked} />
          </Stack>
        ) : (
          <Text size="sm" c="dimmed">
            {item.reviewerName
              ? t("reviewedBy", { name: item.reviewerName })
              : "—"}
          </Text>
        ),
    },
  ];

  const empty =
    rows.length === 0 && !loading && loadError === undefined ? (
      <EmptyState
        title={t(`empty.${filter}.title`)}
        description={t(`empty.${filter}.description`)}
        tone={filter === DEFAULT_APPROVAL_FILTER ? "global" : "filtered"}
        onClearFilters={
          filter === DEFAULT_APPROVAL_FILTER
            ? undefined
            : () => updateFilter(DEFAULT_APPROVAL_FILTER)
        }
      />
    ) : undefined;

  return (
    <PageContainer variant="full">
      <Stack gap="lg">
        <PageHeader
          title={t("title")}
          actions={
            <Select
              aria-label={t("filter.label")}
              data={[
                ...APPROVAL_STATES.map((value) => ({
                  value,
                  label: t(`filter.states.${value}`),
                })),
                { value: "all", label: t("filter.all") },
              ]}
              value={filter}
              onChange={(value) => {
                if (isApprovalFilter(value)) updateFilter(value);
              }}
              allowDeselect={false}
              w={200}
              comboboxProps={{ withinPortal: true }}
            />
          }
        />
        {notice && (
          <Text role="status" size="sm">
            {notice}
          </Text>
        )}
        <DataTable
          ariaLabel={t("table.label")}
          columns={columns}
          rows={rows}
          getRowKey={(row) => row.id}
          loading={loading}
          error={loadError}
          onRetry={queue.reload}
          minWidth={960}
          empty={empty}
        />
      </Stack>
      <RequestReview
        item={reviewing}
        onClose={() => setReviewing(undefined)}
        onDecided={(item, action) => {
          setReviewing(undefined);
          setNotice(
            t(
              action === "approve"
                ? "notices.approved"
                : action === "reject"
                  ? "notices.rejected"
                  : "notices.changes",
              { name: item.subjectName },
            ),
          );
          invalidate("approval.list");
          invalidate("promotion.");
          queue.reload();
        }}
      />
      <ConfirmModal
        opened={decision !== undefined}
        onClose={() => {
          if (!pending) {
            setDecision(undefined);
            setNote("");
          }
        }}
        onConfirm={confirm}
        title={
          decision
            ? t(
                decision.action === "approve"
                  ? "decision.approveTitle"
                  : "decision.rejectTitle",
                { name: decision.item.subjectName },
              )
            : ""
        }
        confirmLabel={
          decision?.action === "reject"
            ? t("decision.confirmReject")
            : t("decision.confirmApprove")
        }
        color={decision?.action === "reject" ? "red" : "teal"}
        pending={pending}
      >
        <Stack gap="sm">
          <Text size="sm">
            {decision
              ? t(
                  decision.action === "approve"
                    ? "decision.approveBody"
                    : "decision.rejectBody",
                  { name: decision.item.subjectName },
                )
              : ""}
          </Text>
          <Textarea
            label={t("decision.note")}
            value={note}
            onChange={(event) => setNote(event.currentTarget.value)}
            maxLength={500}
            autosize
            minRows={2}
          />
        </Stack>
      </ConfirmModal>
    </PageContainer>
  );
}
