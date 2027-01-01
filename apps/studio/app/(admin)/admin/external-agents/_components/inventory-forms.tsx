"use client";

import {
  Alert,
  Button,
  Group,
  Modal,
  Select,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import { ExternalAgent } from "@xone/contracts/external-agent";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "@/app/_lib/client";
import { useAction } from "@/app/_lib/use-request";
import { parseImport } from "../_lib/import";

/** Records one agent, or replaces what was recorded about it. Mounted only while open. */
export function RecordModal({
  current,
  onClose,
  onSaved,
}: {
  current?: ExternalAgent.Info;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("Inventory");
  const action = useAction();
  const [values, setValues] = useState({
    name: current?.name ?? "",
    tool: current?.tool ?? "",
    owner: current?.owner ?? "",
    purpose: current?.purpose ?? "",
    url: current?.url ?? "",
    status: current?.status ?? "running",
  });
  const [invalid, setInvalid] = useState<Record<string, boolean>>({});

  const field = (name: "name" | "tool" | "owner" | "url") => ({
    label: t(`fields.${name}`),
    value: values[name],
    error: invalid[name] ? t(`invalid.${name}`) : undefined,
    onChange: (event: { currentTarget: { value: string } }) => {
      const value = event.currentTarget.value;
      setValues((before) => ({ ...before, [name]: value }));
    },
  });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = ExternalAgent.Input.safeParse(values);
    if (!parsed.success) {
      setInvalid(
        Object.fromEntries(
          parsed.error.issues.map((issue) => [String(issue.path[0]), true]),
        ),
      );
      return;
    }
    const saved = await action.run(() =>
      current
        ? client.externalAgent.update(current.id, parsed.data)
        : client.externalAgent.create(parsed.data),
    );
    if (saved) onSaved();
  }

  return (
    <Modal opened onClose={onClose} title={t(current ? "edit" : "add")}>
      <form onSubmit={(event) => void submit(event)} noValidate>
        <Stack gap="sm">
          {action.error && <Alert color="red">{action.error}</Alert>}
          <TextInput required data-autofocus {...field("name")} />
          <TextInput
            required
            {...field("tool")}
            description={t("fields.toolHint")}
          />
          <TextInput {...field("owner")} />
          <Textarea
            label={t("fields.purpose")}
            value={values.purpose}
            maxLength={1000}
            autosize
            minRows={2}
            onChange={(event) => {
              const purpose = event.currentTarget.value;
              setValues((before) => ({ ...before, purpose }));
            }}
          />
          <TextInput {...field("url")} description={t("fields.urlHint")} />
          <Select
            label={t("fields.status")}
            value={values.status}
            allowDeselect={false}
            data={ExternalAgent.Status.options.map((value) => ({
              value,
              label: t(`status.${value}`),
            }))}
            onChange={(value) =>
              value &&
              setValues((before) => ({
                ...before,
                status: value as ExternalAgent.Status,
              }))
            }
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("cancel")}
            </Button>
            <Button type="submit" loading={action.pending}>
              {t("save")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

/** Takes a list exported from another tool, pasted as CSV or JSON. */
export function ImportModal({
  onClose,
  onImported,
}: {
  onClose: () => void;
  onImported: () => void;
}) {
  const t = useTranslations("Inventory");
  const action = useAction();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState<string>();
  const [result, setResult] = useState<ExternalAgent.ImportResult>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsed = parseImport(text);
    setResult(undefined);
    if ("problem" in parsed) {
      setProblem(
        parsed.problem === "format"
          ? t("import.format")
          : parsed.row === undefined
            ? parsed.problem
            : t("import.row", { row: parsed.row, problem: parsed.problem }),
      );
      return;
    }
    setProblem(undefined);
    const done = await action.run(() =>
      client.externalAgent.import(parsed.input),
    );
    if (!done) return;
    setResult(done.value);
    onImported();
  }

  return (
    <Modal opened onClose={onClose} title={t("import.title")} size="lg">
      <form onSubmit={(event) => void submit(event)} noValidate>
        <Stack gap="sm">
          {(problem ?? action.error) && (
            <Alert color="red">{problem ?? action.error}</Alert>
          )}
          {result && <Alert color="green">{t("import.done", result)}</Alert>}
          <Text size="sm">{t("import.hint")}</Text>
          <Textarea
            label={t("import.label")}
            placeholder="name,tool,owner,purpose,url,status"
            value={text}
            autosize
            minRows={8}
            maxRows={16}
            data-autofocus
            onChange={(event) => setText(event.currentTarget.value)}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              {t("close")}
            </Button>
            <Button
              type="submit"
              loading={action.pending}
              disabled={!text.trim()}
            >
              {t("import.submit")}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
