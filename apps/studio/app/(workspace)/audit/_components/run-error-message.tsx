"use client";

import { Button, Code, Stack, Text } from "@mantine/core";
import type { Run } from "@xone/contracts/run";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { useAction } from "@/app/_lib/use-request";

/**
 * The stored text of a failed run's error, read only when asked for: a provider may quote the request in it, which the
 * audit and its export never carry.
 */
export function RunErrorMessage({
  load,
}: {
  load: () => Promise<Pick<Run.Info, "answer">>;
}) {
  const t = useTranslations("Audit.runs.message");
  const [text, setText] = useState<string>();
  const { pending, error, run } = useAction();
  const id = useId();
  const shown = text !== undefined;

  async function show() {
    await run(async () => setText((await load()).answer ?? ""));
  }

  return (
    <Stack gap="xs" align="flex-start">
      <Button
        variant="default"
        size="xs"
        className="studio-touch"
        loading={pending}
        aria-expanded={shown}
        aria-controls={shown ? id : undefined}
        onClick={() => (shown ? setText(undefined) : void show())}
      >
        {t(shown ? "hide" : "show")}
      </Button>
      {error !== undefined && (
        <Text size="sm" c="red" role="alert">
          {error}
        </Text>
      )}
      {shown && (
        <Stack gap={4} id={id} role="status" w="100%">
          <Text size="xs" c="dimmed">
            {t("hint")}
          </Text>
          <Code
            block
            style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
          >
            {text || t("empty")}
          </Code>
        </Stack>
      )}
    </Stack>
  );
}
