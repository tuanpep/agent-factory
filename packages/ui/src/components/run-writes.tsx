"use client";

import {
  Alert,
  Anchor,
  Button,
  Group,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconHelpCircle } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";

import { summarizeArguments } from "./run-call";

/** The stored record of one write, as the view here reads it. */
export type RunWriteValue = {
  id: string;
  tool: string;
  arguments: string;
  state: string;
  reconciliation?: {
    outcome: "applied" | "not_applied";
    source: "lookup" | "person";
    reference?: string;
    url?: string;
  };
};

export type RunWriteFinding = {
  outcome: "applied" | "not_applied";
  reference?: string;
  url?: string;
};

/**
 * The writes of a run that may or may not have happened, and where a person records what they found in the service.
 * A review adds no event to the run, so the records are read from the site rather than from the timeline.
 */
export function RunWrites({
  revision,
  load,
  onReview,
  hideArguments,
}: {
  /** For audit views: names each write by its effect ID, which the service was sent, and not by what was sent. */
  hideArguments?: boolean;
  /** Changes when the run reports another unconfirmed write. Empty when it has none, and then nothing is read. */
  revision: string;
  load: () => Promise<RunWriteValue[]>;
  onReview: (writeID: string, finding: RunWriteFinding) => Promise<unknown>;
}) {
  const t = useTranslations("RunOutcome.write");
  const [writes, setWrites] = useState<RunWriteValue[]>([]);
  const [failed, setFailed] = useState(false);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });

  const refresh = useCallback(
    () =>
      loader.current().then(
        (found) => {
          setWrites(found.filter((write) => write.state === "unknown"));
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [],
  );

  useEffect(() => {
    if (revision) void refresh();
  }, [revision, refresh]);

  if (!revision || (!failed && writes.length === 0)) return null;
  return (
    <Alert
      role="group"
      color="orange"
      title={t("title")}
      icon={<IconHelpCircle size={18} aria-hidden />}
    >
      <Stack gap="md">
        {failed && (
          <Group gap="sm">
            <Text size="sm" role="alert">
              {t("loadFailed")}
            </Text>
            <Button size="xs" variant="default" onClick={() => void refresh()}>
              {t("retry")}
            </Button>
          </Group>
        )}
        {writes.map((write) => (
          <UnknownWrite
            key={write.id}
            write={write}
            hideArguments={hideArguments}
            onReview={async (finding) => {
              // Someone else may have recorded it first: either way, show what is stored now.
              await onReview(write.id, finding).finally(refresh);
            }}
          />
        ))}
      </Stack>
    </Alert>
  );
}

function UnknownWrite({
  write,
  hideArguments,
  onReview,
}: {
  write: RunWriteValue;
  hideArguments?: boolean;
  onReview: (finding: RunWriteFinding) => Promise<void>;
}) {
  const t = useTranslations("RunOutcome.write");
  const [outcome, setOutcome] = useState<RunWriteFinding["outcome"]>();
  const [reference, setReference] = useState("");
  const [url, setURL] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const item = useRef<HTMLDivElement>(null);
  const found = write.reconciliation;
  const incomplete = outcome === "applied" && reference.trim() === "";

  async function save() {
    if (!outcome || saving || incomplete) return;
    setSaving(true);
    setError(undefined);
    await onReview({
      outcome,
      ...(outcome === "applied"
        ? {
            reference: reference.trim(),
            ...(url.trim() ? { url: url.trim() } : {}),
          }
        : {}),
    }).then(
      // The controls leave the page, so the keyboard stays with the write they were about.
      () => item.current?.focus(),
      (cause: unknown) =>
        setError(cause instanceof Error ? cause.message : String(cause)),
    );
    setSaving(false);
  }

  const submitOnEnter = (event: React.KeyboardEvent) => {
    if (event.key !== "Enter") return;
    // This can sit inside another form, which Enter must not submit.
    event.preventDefault();
    void save();
  };

  return (
    <Stack
      gap="xs"
      ref={item}
      tabIndex={-1}
      role="group"
      aria-label={write.tool}
    >
      <Text size="sm" style={{ overflowWrap: "anywhere" }}>
        <Text span ff="monospace" size="sm">
          {write.tool}
        </Text>{" "}
        {hideArguments
          ? t("effect", { id: write.id })
          : summarizeArguments(write.arguments)}
      </Text>
      {found ? (
        <Text size="sm" role="status" style={{ overflowWrap: "anywhere" }}>
          {t(`${found.outcome}.${found.source}`)}
          {found.reference &&
            (found.url ? (
              <>
                {" "}
                <Anchor
                  size="sm"
                  href={found.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {found.reference}
                </Anchor>
              </>
            ) : (
              ` ${found.reference}`
            ))}
        </Text>
      ) : (
        <>
          <Text size="sm">{t("prompt")}</Text>
          {!outcome && (
            <Group gap="sm">
              <Button
                size="xs"
                variant="default"
                onClick={() => setOutcome("applied")}
              >
                {t("happened")}
              </Button>
              <Button
                size="xs"
                variant="default"
                onClick={() => setOutcome("not_applied")}
              >
                {t("didNotHappen")}
              </Button>
            </Group>
          )}
          {outcome === "applied" && (
            <>
              <TextInput
                size="xs"
                label={t("reference")}
                description={t("referenceHint")}
                required
                maxLength={500}
                value={reference}
                onChange={(event) => setReference(event.currentTarget.value)}
                onKeyDown={submitOnEnter}
                disabled={saving}
              />
              <TextInput
                size="xs"
                label={t("link")}
                type="url"
                value={url}
                onChange={(event) => setURL(event.currentTarget.value)}
                onKeyDown={submitOnEnter}
                disabled={saving}
              />
            </>
          )}
          {outcome && (
            <>
              <Text size="xs">
                {t(outcome === "applied" ? "appliedNote" : "notAppliedNote")}
              </Text>
              <Group gap="sm">
                <Button
                  size="xs"
                  loading={saving}
                  disabled={incomplete}
                  onClick={() => void save()}
                >
                  {t(outcome === "applied" ? "saveApplied" : "saveNotApplied")}
                </Button>
                <Button
                  size="xs"
                  variant="subtle"
                  disabled={saving}
                  onClick={() => {
                    setOutcome(undefined);
                    setError(undefined);
                  }}
                >
                  {t("cancel")}
                </Button>
              </Group>
            </>
          )}
        </>
      )}
      {error && !found && (
        <Text size="xs" c="red" role="alert">
          {error}
        </Text>
      )}
    </Stack>
  );
}
