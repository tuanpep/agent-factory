"use client";

import { Alert, Anchor, Button, Group, Stack, Text } from "@mantine/core";
import type { RunAudit } from "@xone/contracts/run-audit";
import { RunWrites } from "@xone/ui/components/run-writes";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { client } from "@/app/_lib/client";
import { downloadBlob } from "@/app/_lib/download";
import { errorMessage } from "@/app/_lib/errors";

import { RunAuditView } from "./run-audit";
import { RunErrorMessage } from "./run-error-message";

/** How often a run that has not ended is read again. */
const REFRESH_MS = 3000;

/**
 * Reads one run's audit and exports it. It is never cached: what was shown is dropped as soon as the server refuses a
 * read or an export, so a person whose access was taken away keeps nothing on screen.
 */
export function RunAuditPanel({
  runID,
  agentID,
  agent,
  source = client.run,
}: {
  runID: string;
  agentID: string;
  agent: string;
  source?: Pick<
    typeof client.run,
    "audit" | "auditExport" | "get" | "writes" | "review"
  >;
}) {
  const t = useTranslations("Audit.runs");
  const [audit, setAudit] = useState<RunAudit.Info>();
  const [error, setError] = useState<string>();
  const [exportError, setExportError] = useState<string>();
  const [exporting, setExporting] = useState(false);

  const load = useCallback(
    () =>
      source.audit(runID).then(
        (found) => {
          setAudit(found);
          setError(undefined);
        },
        (cause: unknown) => {
          setAudit(undefined);
          setError(errorMessage(cause));
        },
      ),
    [source, runID],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const running = audit?.run.status === "running";
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  async function download() {
    setExporting(true);
    setExportError(undefined);
    await source.auditExport(runID).then(
      (found) =>
        downloadBlob(
          new Blob([JSON.stringify(found, null, 2)], {
            type: "application/json",
          }),
          `run-audit-${runID}.json`,
        ),
      async (cause: unknown) => {
        setExportError(errorMessage(cause));
        // The refusal may mean the person may no longer see any of it.
        await load();
      },
    );
    setExporting(false);
  }

  return (
    <FormSection
      title={agent}
      actions={
        <Group gap="sm">
          <Anchor component={Link} href={`/agents/${agentID}`}>
            {t("agent")}
          </Anchor>
          <Button
            variant="default"
            size="xs"
            loading={exporting}
            disabled={!audit}
            onClick={() => void download()}
          >
            {t("export")}
          </Button>
        </Group>
      }
    >
      {exportError && (
        <Alert color="red" role="alert">
          {t("exportFailed", { message: exportError })}
        </Alert>
      )}
      {audit ? (
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            {t("privacy")}
          </Text>
          <RunAuditView
            node={audit.run}
            review={(node) => (
              <>
                {node.status === "failed" && (
                  <RunErrorMessage
                    key={node.runID}
                    load={() => source.get(node.runID)}
                  />
                )}
                <RunWrites
                  hideArguments
                  revision={node.effects
                    .filter(
                      (effect) =>
                        effect.state === "unknown" && !effect.reconciliation,
                    )
                    .map((effect) => effect.id)
                    .join(" ")}
                  load={() => source.writes(node.runID)}
                  onReview={(writeID, finding) =>
                    source.review(node.runID, writeID, finding).finally(load)
                  }
                />
              </>
            )}
          />
        </Stack>
      ) : (
        <LoadState error={error} onRetry={() => void load()} />
      )}
    </FormSection>
  );
}
