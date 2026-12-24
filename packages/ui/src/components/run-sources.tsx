"use client";

import {
  ActionIcon,
  Button,
  Group,
  Paper,
  Stack,
  Text,
  Tooltip,
} from "@mantine/core";
import {
  IconChevronRight,
  IconDownload,
  IconFileOff,
  IconFileText,
} from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

export type RunSource = {
  knowledgeBaseID: string;
  knowledgeBaseName: string;
  documentID: string;
  documentName: string;
  chunkIndex: number;
  text: string;
  /** The evidence may not be shown, or is gone: names and text are empty. */
  unavailable?: boolean;
};

/** Source passages recorded by the run's knowledge tools. The app owns the download call. */
export function RunSources<T extends RunSource>({
  citations,
  onDownload,
}: {
  citations?: readonly T[];
  onDownload: (citation: T) => Promise<void>;
}) {
  const t = useTranslations("RunOutcome");
  if (!citations?.length) return null;
  return (
    <Stack component="section" aria-label={t("sources")} gap="xs">
      <Text size="xs" fw={600} c="dimmed">
        {t("sources")}
      </Text>
      {citations.map((citation) => {
        const key = `${citation.knowledgeBaseID}:${citation.documentID}:${citation.chunkIndex}`;
        return citation.unavailable ? (
          <Paper key={key} withBorder radius="md" p="xs">
            <Group gap="xs" wrap="nowrap">
              <IconFileOff
                size={18}
                aria-hidden
                color="var(--mantine-color-dimmed)"
                style={{ flex: "none" }}
              />
              <Text size="sm" c="dimmed">
                {t("sourceUnavailable")}
              </Text>
            </Group>
          </Paper>
        ) : (
          <SourceCard
            key={key}
            citation={citation}
            onDownload={() => onDownload(citation)}
          />
        );
      })}
    </Stack>
  );
}

function SourceCard({
  citation,
  onDownload,
}: {
  citation: RunSource;
  onDownload: () => Promise<void>;
}) {
  const t = useTranslations("RunOutcome");
  const passageID = useId();
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<"downloading" | "failed" | null>(null);
  const download = t("downloadNamed", { name: citation.documentName });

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
          rightSection={
            <IconChevronRight
              size={14}
              aria-hidden
              style={{ transform: open ? "rotate(90deg)" : undefined }}
            />
          }
        >
          {open ? t("hidePassage") : t("showPassage")}
        </Button>
        <Tooltip label={download}>
          <ActionIcon
            variant="subtle"
            color="gray"
            aria-label={download}
            loading={state === "downloading"}
            onClick={() => {
              setState("downloading");
              void onDownload().then(
                () => setState(null),
                () => setState("failed"),
              );
            }}
          >
            <IconDownload size={16} aria-hidden />
          </ActionIcon>
        </Tooltip>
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
