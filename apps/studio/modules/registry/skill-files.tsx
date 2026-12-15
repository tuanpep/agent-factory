"use client";

import {
  ActionIcon,
  Alert,
  Anchor,
  Button,
  Code,
  FileButton,
  Group,
  Input,
  Modal,
  ScrollArea,
  Stack,
  Text,
} from "@mantine/core";
import { Api } from "@xone/contracts/api";
import { Registry } from "@xone/contracts/registry";
import { IconFileText, IconTrash, IconUpload } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { client } from "../lib/client";
import { useAction } from "../lib/use-request";

/** Documents attached to a stored skill. Changes apply at once, without saving the form. */
export function SkillFiles({
  itemID,
  files,
  onChange,
}: {
  itemID: string;
  files: Registry.SkillFile[];
  onChange: () => void;
}) {
  const t = useTranslations("Registry");
  const { pending, error, run } = useAction();
  const [shown, setShown] = useState<{ name: string; text: string }>();

  async function upload(file: File | null) {
    if (!file) return;
    if (await run(() => client.registry.upload(itemID, file, file.name)))
      onChange();
  }

  async function remove(fileID: string) {
    if (await run(() => client.registry.removeFile(itemID, fileID))) onChange();
  }

  async function view(file: Registry.SkillFile) {
    const done = await run(() => client.registry.fileText(itemID, file.id));
    if (done) setShown({ name: file.name, text: done.value.text });
  }

  return (
    <Input.Wrapper label={t("files")}>
      <Stack gap="xs" align="flex-start">
        {files.map((file) => (
          <Group key={file.id} gap="xs" wrap="nowrap" w="100%">
            <Anchor
              href={Api.path(Api.routes.registry.download.path, {
                itemID,
                fileID: file.id,
              })}
              size="sm"
              flex={1}
              truncate
            >
              {file.name}
            </Anchor>
            <Text size="xs" c="dimmed">
              {t("fileSize", { kb: Math.ceil(file.size / 1024) })}
            </Text>
            <ActionIcon
              variant="subtle"
              color="gray"
              aria-label={t("viewText", { name: file.name })}
              onClick={() => void view(file)}
            >
              <IconFileText size={16} aria-hidden />
            </ActionIcon>
            <ActionIcon
              variant="subtle"
              color="red"
              aria-label={t("removeFile", { name: file.name })}
              onClick={() => void remove(file.id)}
            >
              <IconTrash size={16} aria-hidden />
            </ActionIcon>
          </Group>
        ))}
        <FileButton onChange={(file) => void upload(file)}>
          {(props) => (
            <Button
              {...props}
              variant="light"
              loading={pending}
              leftSection={<IconUpload size={16} aria-hidden />}
            >
              {t("upload")}
            </Button>
          )}
        </FileButton>
        {error && <Alert color="red">{error}</Alert>}
      </Stack>
      <Modal
        opened={shown !== undefined}
        onClose={() => setShown(undefined)}
        title={shown?.name}
        size="xl"
      >
        <ScrollArea.Autosize mah="60vh">
          <Code block>{shown?.text}</Code>
        </ScrollArea.Autosize>
      </Modal>
    </Input.Wrapper>
  );
}
