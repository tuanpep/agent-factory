"use client";

import { Button, Modal, Stack, Textarea, Typography } from "@mantine/core";
import { useTranslations } from "next-intl";
import { useState } from "react";
import Markdown from "react-markdown";

export function PromptEditor({
  id,
  label,
  value,
  onChange,
  error,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
}) {
  const t = useTranslations("PromptEditor");
  const [mode, setMode] = useState<"inline" | "write" | "preview">("inline");
  const preview = mode === "preview";

  return (
    <Stack gap="xs">
      <Textarea
        id={id}
        label={label}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
        error={error}
        disabled={disabled}
        rows={12}
        resize="vertical"
      />
      <Button
        type="button"
        variant="light"
        size="xs"
        style={{ alignSelf: "flex-start" }}
        disabled={disabled}
        onClick={() => setMode("write")}
      >
        {t("expand")}
      </Button>
      <Modal
        fullScreen
        opened={mode !== "inline"}
        onClose={() => setMode("inline")}
        title={label}
        closeButtonProps={{ "aria-label": t("close") }}
      >
        <Button
          type="button"
          variant="light"
          mb="sm"
          onClick={() => setMode(preview ? "write" : "preview")}
        >
          {preview ? t("write") : t("preview")}
        </Button>
        <div hidden={preview}>
          <Textarea
            data-autofocus
            aria-label={label}
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.currentTarget.value)}
            styles={{
              input: {
                height: "calc(100dvh - 9rem)",
                fontFamily: "var(--mantine-font-family-monospace)",
              },
            }}
          />
        </div>
        {preview && (
          <Typography style={{ overflowWrap: "anywhere", overflowX: "auto" }}>
            <Markdown disallowedElements={["img", "a"]} unwrapDisallowed>
              {value}
            </Markdown>
          </Typography>
        )}
      </Modal>
    </Stack>
  );
}
