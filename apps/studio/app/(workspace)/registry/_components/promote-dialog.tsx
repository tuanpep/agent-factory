"use client";

import {
  Alert,
  Button,
  Group,
  List,
  Modal,
  NativeSelect,
  Stack,
  Switch,
  Text,
  TextInput,
  Textarea,
} from "@mantine/core";
import { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import { useReturnFocus } from "@/app/_lib/use-return-focus";
import { useCallback, useEffect, useState } from "react";

import { LoadedDiff } from "@/app/_components/release/diff";
import { conflictOf, errorMessage } from "@/app/_lib/errors";
import {
  gateFailureMessages,
  getLabelGate,
  isGateFailure,
  runRegistryChecks,
  setLabelGate,
} from "../_lib/promote";
import { fetchRegistryDiff, promoteRegistryLabel } from "../_lib/history";
import {
  buildPromoteInput,
  comparisonPair,
  defaultTargetVersion,
  parseLabelName,
  rollbackTargets,
  type MoveMode,
} from "../_lib/labels";
import { ImpactList } from "./impact-list";

export type PromoteDialogProps = {
  opened: boolean;
  onClose: () => void;
  itemID: string;
  /** A label that points at a version, one that moves back, or a new one that is named in the dialog. */
  mode?: MoveMode;
  label?: string;
  /** The version to preselect. */
  target?: number;
  /** Current version this label points at, if any. */
  currentVersion?: number;
  versions: Registry.VersionSummary[];
  usage?: Registry.Usage;
  readOnly?: boolean;
  /** What moving this label changes for agents. */
  note?: string;
  /** The item as the server now holds it, also after a conflicting move. */
  onPromoted: (item: Registry.Item) => void;
};

type GateLoad = {
  requireTests: boolean;
  checks: Registry.Check[];
  error?: string;
};

/** Promote a label to a version: static checks, requireTests gate, override with reason. */
export function PromoteDialog({
  opened,
  onClose,
  itemID,
  mode = "promote",
  label,
  target,
  currentVersion,
  versions,
  usage,
  readOnly = false,
  note,
  onPromoted,
}: PromoteDialogProps) {
  useReturnFocus(opened);
  const tComponents = useTranslations("Components");
  const t = useTranslations("Registry.promote");
  const tLabels = useTranslations("Registry.labels");
  const [version, setVersion] = useState<number | undefined>(target);
  const [labelName, setLabelName] = useState("");
  const [nameError, setNameError] = useState<string>();
  const [requireTests, setRequireTests] = useState(false);
  const [gateLoad, setGateLoad] = useState<GateLoad>();
  const [pending, setPending] = useState(false);
  const [reason, setReason] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [showOverride, setShowOverride] = useState(false);
  const [gateFailures, setGateFailures] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [gateError, setGateError] = useState<string>();

  useEffect(() => {
    // A label that does not exist yet has no gate.
    if (!opened || label === undefined) return;
    let cancelled = false;
    void (async () => {
      try {
        const [gate, checks] = await Promise.all([
          getLabelGate(itemID, label),
          runRegistryChecks(itemID),
        ]);
        if (cancelled) return;
        setRequireTests(gate.requireTests);
        setGateLoad({ requireTests: gate.requireTests, checks });
      } catch (cause) {
        if (cancelled) return;
        const message = errorMessage(cause);
        setGateLoad({ requireTests: false, checks: [], error: message });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [opened, itemID, label]);

  const adding = mode === "add";
  const available =
    mode === "rollback" ? rollbackTargets(versions, currentVersion) : versions;
  const selected =
    version ?? defaultTargetVersion(mode, versions, currentVersion);
  const effectiveLabel = adding ? labelName.trim() : (label ?? "");
  const pair =
    selected === undefined
      ? undefined
      : comparisonPair(adding ? undefined : currentVersion, selected, versions);
  const from = pair?.from;
  const to = pair?.to;
  const loadDiff = useCallback(async () => {
    if (from === undefined || to === undefined) return { rows: [] };
    const diff = await fetchRegistryDiff(itemID, from, to);
    return {
      rows: diff.fields,
      files: (diff.files ?? []).map((file) => ({
        path: file.name,
        before: file.before ?? undefined,
        after: file.after ?? undefined,
      })),
    };
  }, [itemID, from, to]);
  const checks = gateLoad?.checks;
  const loading = !adding && gateLoad === undefined;
  const hasErrors = (checks ?? []).some((check) => check.level === "error");
  const blocked = pending || loading || readOnly || selected === undefined;

  async function toggleGate(next: boolean) {
    setRequireTests(next);
    setGateError(undefined);
    try {
      const saved = await setLabelGate(itemID, label!, { requireTests: next });
      setRequireTests(saved.requireTests);
    } catch (cause) {
      setRequireTests(!next);
      setGateError(errorMessage(cause));
    }
  }

  async function submit(withOverride: boolean) {
    if (selected === undefined || blocked) return;
    let finalLabel = label;
    if (adding) {
      const parsed = parseLabelName(labelName);
      if ("error" in parsed) {
        setNameError(tLabels(`errors.${parsed.error}`));
        return;
      }
      finalLabel = parsed.label;
    }
    if (finalLabel === undefined) return;
    if (withOverride && !overrideReason.trim()) {
      setError(t("overrideRequired"));
      return;
    }
    const built = buildPromoteInput({
      version: selected,
      ...(adding || currentVersion === undefined
        ? {}
        : { expectedVersion: currentVersion }),
      reason,
    });
    if ("issues" in built) {
      setError(
        built.issues.reason
          ? tLabels("errors.reason")
          : tLabels("errors.invalid"),
      );
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      onPromoted(
        await promoteRegistryLabel(itemID, finalLabel, {
          ...built.input,
          ...(withOverride
            ? { override: { reason: overrideReason.trim() } }
            : {}),
        }),
      );
      onClose();
    } catch (cause) {
      if (isGateFailure(cause) && !withOverride) {
        // The list of failures says it all; the raw message would repeat it with field paths.
        setGateFailures(gateFailureMessages(cause));
        setShowOverride(true);
      } else {
        setError(errorMessage(cause));
        // Someone else moved the label first: show where it points now.
        const moved = Registry.Item.safeParse(conflictOf(cause)?.current);
        if (moved.success) onPromoted(moved.data);
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      closeButtonProps={{ "aria-label": tComponents("close") }}
      opened={opened}
      onClose={() => {
        if (!pending) onClose();
      }}
      title={
        adding
          ? tLabels("addTitle")
          : tLabels(mode === "rollback" ? "rollBackTitle" : "promoteTitle", {
              name: label ?? "",
            })
      }
      centered
      size="lg"
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
    >
      <Stack gap="md">
        {adding ? (
          <TextInput
            label={tLabels("labelField")}
            description={tLabels("labelHint")}
            value={labelName}
            onChange={(event) => {
              setLabelName(event.currentTarget.value);
              setNameError(undefined);
            }}
            error={nameError}
            maxLength={40}
            disabled={pending}
            required
          />
        ) : (
          <Text size="sm" c="dimmed">
            {t("description", { name: label ?? "" })}
          </Text>
        )}
        {note && <Text size="sm">{note}</Text>}

        <NativeSelect
          label={tLabels("versionField")}
          data={available.map((entry) => ({
            value: String(entry.version),
            label:
              entry.deprecated === true
                ? tLabels("versionOptionDeprecated", {
                    version: entry.version,
                  })
                : tLabels("versionOption", { version: entry.version }),
          }))}
          value={selected === undefined ? "" : String(selected)}
          onChange={(event) => setVersion(Number(event.currentTarget.value))}
          disabled={blocked || versions.length === 0}
        />

        {currentVersion !== undefined && (
          <Text size="xs" c="dimmed">
            {tLabels("currentVersion", { version: currentVersion })}
          </Text>
        )}

        {pair && (
          <Stack gap={4}>
            <Text size="sm" fw={600}>
              {tLabels("diffTitle")}
            </Text>
            <LoadedDiff
              key={`${pair.from}:${pair.to}`}
              cacheKey={`registry:${itemID}:diff:${pair.from}:${pair.to}`}
              load={loadDiff}
              before={`v${pair.from}`}
              after={`v${pair.to}`}
            />
          </Stack>
        )}

        <TextInput
          label={t("reason")}
          description={t("reasonHint")}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          disabled={blocked}
          maxLength={500}
        />

        {!adding && (
          <Switch
            label={t("requireTests")}
            description={t("requireTestsHint")}
            checked={requireTests}
            onChange={(event) => void toggleGate(event.currentTarget.checked)}
            disabled={blocked}
          />
        )}
        {gateError && (
          <Alert color="red" role="alert">
            {gateError}
          </Alert>
        )}

        {!adding && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {t("checks.title")}
            </Text>
            {loading && (
              <Text size="sm" c="dimmed">
                {t("checks.loading")}
              </Text>
            )}
            {gateLoad?.error && !loading && (
              <Alert color="red" role="alert">
                {gateLoad.error}
              </Alert>
            )}
            {!loading && checks && checks.length === 0 && !gateLoad?.error && (
              <Text size="sm" c="dimmed">
                {t("checks.none")}
              </Text>
            )}
            {!loading && checks && checks.length > 0 && (
              <List size="sm" spacing={4}>
                {checks.map((check, index) => (
                  <List.Item key={`${check.path}-${index}`}>
                    <Group gap="xs" wrap="nowrap" align="flex-start">
                      <Text
                        size="xs"
                        fw={600}
                        c={check.level === "error" ? "red" : "yellow.8"}
                      >
                        {t(`checks.level.${check.level}`)}
                      </Text>
                      <Text size="sm">
                        <Text span ff="monospace" size="xs">
                          {check.path}
                        </Text>
                        {`: ${check.message}`}
                      </Text>
                    </Group>
                  </List.Item>
                ))}
              </List>
            )}
            {hasErrors && (
              <Alert color="yellow" role="status">
                {t("checks.hasErrors")}
              </Alert>
            )}
          </Stack>
        )}

        <ImpactList label={effectiveLabel} usage={usage} />

        {gateFailures.length > 0 && (
          <Stack gap="xs">
            <Text size="sm" fw={600}>
              {t("tests.title")}
            </Text>
            <Alert color="red" role="alert">
              <List size="sm" spacing={2}>
                {gateFailures.map((failure, index) => (
                  <List.Item key={index}>{failure}</List.Item>
                ))}
              </List>
            </Alert>
          </Stack>
        )}

        {showOverride && (
          <Textarea
            label={t("override")}
            description={t("overrideHint")}
            value={overrideReason}
            onChange={(event) => setOverrideReason(event.currentTarget.value)}
            disabled={pending || readOnly}
            autosize
            minRows={2}
            maxLength={500}
          />
        )}

        {error && (
          <Alert color="red" role="alert">
            {error}
          </Alert>
        )}

        <Group justify="flex-end" gap="sm">
          <Button
            type="button"
            variant="default"
            disabled={pending}
            onClick={onClose}
          >
            {t("cancel")}
          </Button>
          {showOverride ? (
            <Button
              type="button"
              color="orange"
              loading={pending}
              disabled={blocked || !overrideReason.trim()}
              onClick={() => void submit(true)}
            >
              {t("overrideConfirm")}
            </Button>
          ) : (
            <Button
              type="button"
              color={mode === "rollback" ? "orange" : undefined}
              loading={pending}
              disabled={blocked || available.length === 0}
              onClick={() => void submit(false)}
            >
              {tLabels(
                adding
                  ? "confirmAdd"
                  : mode === "rollback"
                    ? "confirmRollBack"
                    : "confirmPromote",
              )}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
