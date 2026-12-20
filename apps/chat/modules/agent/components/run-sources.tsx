"use client";

import { Button, Group, Paper, Stack, Text } from "@mantine/core";
import {
  IconChevronRight,
  IconDownload,
  IconFileText,
} from "@tabler/icons-react";
import type { Knowledge } from "@xone/contracts/knowledge";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { downloadKnowledgeDocument } from "../lib/download-knowledge";
import classes from "./agent.module.css";
import { IconAction } from "./icon-action";

/** Clickable source passages recorded by the run's knowledge tools. */
export function RunSources({
  citations,
}: {
  citations?: Knowledge.Citation[];
}) {
  const t = useTranslations("Agent");
  if (!citations?.length) return null;
  return (
    <Stack component="section" aria-label={t("sources")} gap="xs">
      <Text size="xs" fw={600} c="dimmed">
        {t("sources")}
      </Text>
      {citations.map((citation) => (
        <SourceCard
          key={`${citation.knowledgeBaseID}:${citation.documentID}:${citation.chunkIndex}`}
          citation={citation}
        />
      ))}
    </Stack>
  );
}

function SourceCard({ citation }: { citation: Knowledge.Citation }) {
  const t = useTranslations("Agent");
  const passageID = useId();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"downloading" | "failed" | null>(null);

  async function download() {
    setState("downloading");
    try {
      await downloadKnowledgeDocument(citation);
      setState(null);
    } catch {
      setState("failed");
    }
  }

  return (
    <Paper withBorder radius="md" p="xs">
      <Group gap="xs" wrap="nowrap">
        <IconFileText
          size={18}
          aria-hidden
          color="var(--mantine-color-dimmed)"
          style={{ flex: "none" }}
        />
        <Stack gap={0} miw={0} flex={1}>
          <Text size="sm" fw={600} truncate>
            {citation.documentName}
          </Text>
          <Text size="xs" c="dimmed" truncate>
            {citation.knowledgeBaseName}
          </Text>
        </Stack>
        <Button
          variant="subtle"
          size="compact-xs"
          aria-expanded={open}
          aria-controls={passageID}
          onClick={() => setOpen(!open)}
        >
          {open ? t("hidePassage") : t("showPassage")}
          <IconChevronRight
            size={14}
            aria-hidden
            className={classes.chevron}
            data-open={open || undefined}
          />
        </Button>
        <IconAction
          label={t("downloadSourceNamed", { filename: citation.documentName })}
          loading={state === "downloading"}
          onClick={() => void download()}
        >
          <IconDownload size={16} aria-hidden />
        </IconAction>
      </Group>
      {open && (
        <Text
          id={passageID}
          size="sm"
          c="dimmed"
          mt="xs"
          style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
        >
          {citation.text}
        </Text>
      )}
      {state === "failed" && (
        <Text size="xs" c="red" role="alert" mt={4}>
          {t("sourceDownloadFailed")}
        </Text>
      )}
    </Paper>
  );
}
