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
import type { Registry } from "@xone/contracts/registry";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";

import { errorMessage } from "@/app/_lib/errors";
import {
  gateFailureMessages,
  getLabelGate,
  isGateFailure,
  promoteLabel,
  runRegistryChecks,
  setLabelGate,
  type ItemLabels,
} from "../_lib/promote";

export type PromoteDialogProps = {
  opened: boolean;
  onClose: () => void;
  itemID: string;
  label: string;
  /** Current version this label points at, if any. */
  currentVersion?: number;
  versions: Registry.VersionSummary[];
  usageAgents: { id: string; name: string }[];
  readOnly?: boolean;
  /** What moving this label changes for agents. */
  note?: string;
  onPromoted: (labels: ItemLabels) => void;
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
  label,
  currentVersion,
  versions,
  usageAgents,
  readOnly = false,
  note,
  onPromoted,
}: PromoteDialogProps) {
  const t = useTranslations("Registry.promote");
  const latest = versions.at(-1)?.version;
  const [version, setVersion] = useState<number | undefined>(latest);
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
    if (!opened) return;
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

  const selected = version ?? latest;
  const checks = gateLoad?.checks;
  const loading = gateLoad === undefined;
  const hasErrors = (checks ?? []).some((check) => check.level === "error");
  const blocked = pending || loading || readOnly || selected === undefined;

  async function toggleGate(next: boolean) {
    setRequireTests(next);
    setGateError(undefined);
    try {
      const saved = await setLabelGate(itemID, label, { requireTests: next });
      setRequireTests(saved.requireTests);
    } catch (cause) {
      setRequireTests(!next);
      setGateError(errorMessage(cause));
    }
  }

  async function submit(withOverride: boolean) {
    if (selected === undefined || blocked) return;
    if (withOverride && !overrideReason.trim()) {
      setError(t("overrideRequired"));
      return;
    }
    setPending(true);
    setError(undefined);
    try {
      const input: Registry.PromoteInput = {
        version: selected,
        ...(currentVersion === undefined
          ? {}
          : { expectedVersion: currentVersion }),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
        ...(withOverride
          ? { override: { reason: overrideReason.trim() } }
          : {}),
      };
      const result = await promoteLabel(itemID, label, input);
      onPromoted(result.labels);
      onClose();
    } catch (cause) {
      if (isGateFailure(cause) && !withOverride) {
        setGateFailures(gateFailureMessages(cause));
        setShowOverride(true);
        setError(errorMessage(cause));
      } else {
        setError(errorMessage(cause));
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <Modal
      opened={opened}
      onClose={() => {
        if (!pending) onClose();
      }}
      title={t("title", { name: label })}
      centered
      size="lg"
      closeOnClickOutside={!pending}
      closeOnEscape={!pending}
      withCloseButton={!pending}
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t("description", { name: label })}
        </Text>
        {note && <Text size="sm">{note}</Text>}

        <NativeSelect
          label={t("version")}
          data={versions.map((entry) => ({
            value: String(entry.version),
            label: t("versionLabel", { version: entry.version }),
          }))}
          value={selected === undefined ? "" : String(selected)}
          onChange={(event) => setVersion(Number(event.currentTarget.value))}
          disabled={blocked || versions.length === 0}
        />

        {currentVersion !== undefined && (
          <Text size="xs" c="dimmed">
            {t("current", { version: currentVersion })}
          </Text>
        )}

        <TextInput
          label={t("reason")}
          description={t("reasonHint")}
          value={reason}
          onChange={(event) => setReason(event.currentTarget.value)}
          disabled={blocked}
          maxLength={500}
        />

        <Switch
          label={t("requireTests")}
          description={t("requireTestsHint")}
          checked={requireTests}
          onChange={(event) => void toggleGate(event.currentTarget.checked)}
          disabled={blocked}
        />
        {gateError && (
          <Alert color="red" role="alert">
            {gateError}
          </Alert>
        )}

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

        <Stack gap="xs">
          <Text size="sm" fw={600}>
            {t("impact.title")}
          </Text>
          {usageAgents.length === 0 ? (
            <Text size="sm" c="dimmed">
              {t("impact.none")}
            </Text>
          ) : (
            <List size="sm" spacing={2}>
              {usageAgents.map((agent) => (
                <List.Item key={agent.id}>{agent.name}</List.Item>
              ))}
            </List>
          )}
        </Stack>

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
              loading={pending}
              disabled={blocked || versions.length === 0}
              onClick={() => void submit(false)}
            >
              {t("confirm")}
            </Button>
          )}
        </Group>
      </Stack>
    </Modal>
  );
}
