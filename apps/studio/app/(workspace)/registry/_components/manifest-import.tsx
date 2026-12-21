"use client";

import {
  Alert,
  Button,
  FileButton,
  Group,
  Modal,
  Select,
  Stack,
  Text,
  Textarea,
} from "@mantine/core";
import type { Manifest } from "@xone/contracts/manifest";
import type { Registry } from "@xone/contracts/registry";
import { IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { FieldIssueSummary } from "@/app/_components/field-issue-summary";
import { mapError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import { manifestApi } from "../_lib/manifest-api";
import {
  inferManifestKind,
  MANIFEST_LABELS,
  parseRegistryManifest,
  readSkillZip,
  REGISTRY_MANIFEST_KINDS,
  type RegistryManifestKind,
} from "../_lib/manifest";

function isManifestKind(value: string | null): value is RegistryManifestKind {
  return (
    value !== null &&
    (REGISTRY_MANIFEST_KINDS as readonly string[]).includes(value)
  );
}

export function RegistryManifestImportModal({
  opened,
  onClose,
  onImported,
  defaultKind,
}: {
  opened: boolean;
  onClose: () => void;
  onImported: (item: Registry.Item) => void;
  defaultKind?: RegistryManifestKind;
}) {
  const t = useTranslations("Registry.manifest");
  const tComponents = useTranslations("Components");
  const importAction = useAction();
  const [kind, setKind] = useState<RegistryManifestKind>(
    defaultKind ?? "prompt",
  );
  const [documentText, setDocumentText] = useState("");
  const [skillFiles, setSkillFiles] = useState<Manifest.SkillFile[]>([]);
  const [issues, setIssues] = useState<Issues>({});
  const [failure, setFailure] = useState<string>();

  function reset() {
    setDocumentText("");
    setSkillFiles([]);
    setKind(defaultKind ?? "prompt");
    setIssues({});
    setFailure(undefined);
  }

  function handleClose() {
    if (importAction.pending) return;
    reset();
    onClose();
  }

  function changeText(value: string) {
    setDocumentText(value);
    setSkillFiles([]);
    setIssues({});
    setFailure(undefined);
  }

  function changeKind(value: string | null) {
    if (!isManifestKind(value)) return;
    setKind(value);
    setIssues({});
    setFailure(undefined);
  }

  async function loadFile(file: File) {
    setIssues({});
    setFailure(undefined);
    if (file.name.toLowerCase().endsWith(".zip")) {
      try {
        const archive = await readSkillZip(
          new Uint8Array(await file.arrayBuffer()),
        );
        if (!archive.ok) {
          setSkillFiles([]);
          setIssues({ manifest: t(`errors.${archive.error}`) });
          return;
        }
        setDocumentText(archive.markdown);
        setSkillFiles(archive.files);
        setKind("skill");
      } catch {
        setSkillFiles([]);
        setIssues({ manifest: t("errors.readFile") });
      }
      return;
    }
    try {
      const text = await file.text();
      setDocumentText(text);
      setSkillFiles([]);
      const inferred = inferManifestKind(file.name, text);
      if (inferred) setKind(inferred);
    } catch {
      setIssues({ manifest: t("errors.readFile") });
    }
  }

  async function handleImport() {
    if (importAction.pending) return;
    setFailure(undefined);
    const parsed = parseRegistryManifest(kind, documentText, skillFiles);
    if (!parsed.ok) {
      setIssues(
        "issues" in parsed
          ? parsed.issues
          : { manifest: t(`errors.${parsed.error}`) },
      );
      return;
    }
    setIssues({});
    const done = await importAction.runDetailed(() =>
      manifestApi.import(parsed.input),
    );
    if ("failure" in done) {
      const mapped = mapError(done.failure);
      setIssues(mapped.issues);
      setFailure(mapped.message);
      return;
    }
    reset();
    onImported(done.value);
    onClose();
  }

  return (
    <Modal
      opened={opened}
      onClose={handleClose}
      title={t("importTitle")}
      centered
      size="lg"
      closeOnClickOutside={!importAction.pending}
      closeOnEscape={!importAction.pending}
      withCloseButton={!importAction.pending}
      closeButtonProps={{ "aria-label": tComponents("close") }}
    >
      <Stack gap="md">
        <Text size="sm" c="dimmed">
          {t("importHint")}
        </Text>
        <Select
          label={t("kindLabel")}
          data={REGISTRY_MANIFEST_KINDS.map((value) => ({
            value,
            label: t(`kinds.${value}`),
          }))}
          value={kind}
          onChange={changeKind}
          allowDeselect={false}
          disabled={importAction.pending}
          comboboxProps={{ withinPortal: true }}
        />
        <Group gap="sm">
          <FileButton
            accept=".md,.markdown,.yaml,.yml,.json,.zip,text/markdown,application/yaml,application/json,application/zip"
            onChange={(file) => {
              if (file) void loadFile(file);
            }}
            disabled={importAction.pending}
            inputProps={{ "aria-label": t("chooseFile") }}
          >
            {(props) => (
              <Button
                {...props}
                type="button"
                variant="default"
                leftSection={<IconUpload size={16} aria-hidden />}
                loading={importAction.pending}
                disabled={importAction.pending}
              >
                {t("chooseFile")}
              </Button>
            )}
          </FileButton>
        </Group>
        <Textarea
          id="registry-manifest-import-text"
          label={t("manifestLabel")}
          description={t("manifestDescription")}
          value={documentText}
          onChange={(event) => changeText(event.currentTarget.value)}
          error={issueAt(issues, "manifest")}
          minRows={10}
          disabled={importAction.pending}
          spellCheck={false}
          styles={{
            input: {
              fontFamily: "var(--mantine-font-family-monospace)",
              fontSize: "var(--mantine-font-size-sm)",
            },
          }}
        />
        {failure && (
          <Alert color="red" title={t("failed")} role="alert">
            <Text size="sm">{failure}</Text>
          </Alert>
        )}
        <FieldIssueSummary
          id="registry-manifest-import-issues"
          issues={issues}
          labels={MANIFEST_LABELS}
        />
        <Group justify="flex-end" gap="sm">
          <Button
            type="button"
            variant="default"
            onClick={handleClose}
            disabled={importAction.pending}
          >
            {t("cancel")}
          </Button>
          <Button
            type="button"
            loading={importAction.pending}
            disabled={importAction.pending}
            onClick={() => void handleImport()}
          >
            {t("import")}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}
