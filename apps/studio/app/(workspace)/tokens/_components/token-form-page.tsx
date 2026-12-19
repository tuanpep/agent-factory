"use client";

import {
  Alert,
  Anchor,
  Box,
  Breadcrumbs,
  Button,
  Checkbox,
  Group,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { CopyButton } from "@/app/_components/copy-button";
import { EditorPage } from "@/app/_components/editor-page";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { invalidate, useAction } from "@/app/_lib/use-request";
import {
  DEFAULT_TOKEN_FORM,
  TOKEN_SCOPES,
  validateCreateToken,
  type TokenForm,
} from "../_lib/token-form";

function TokenBreadcrumbs({ current }: { current: string }) {
  const t = useTranslations("Tokens");
  return (
    <Breadcrumbs>
      <Anchor component={Link} href="/tokens" size="sm">
        {t("title")}
      </Anchor>
      <span>{current}</span>
    </Breadcrumbs>
  );
}

/** Creates a personal access token and shows the raw value once. */
export function TokenCreatePage() {
  const t = useTranslations("Tokens");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [draft, setDraft] = useState<TokenForm>(DEFAULT_TOKEN_FORM);
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<{
    name: string;
    token: string;
  }>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const found = validateCreateToken(draft);
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    const result = await runDetailed(() => client.token.create(found.input));
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    setCreated({ name: result.value.name, token: result.value.token });
    invalidate("token.list");
  }

  if (created) {
    return (
      <EditorPage
        title={t("create.title")}
        breadcrumbs={<TokenBreadcrumbs current={t("create.title")} />}
        width="form"
      >
        <Alert color="green" role="status">
          <Stack gap="sm">
            <Text size="sm">{t("create.ready", { name: created.name })}</Text>
            <Text
              size="sm"
              component="code"
              style={{ wordBreak: "break-all", userSelect: "all" }}
            >
              {created.token}
            </Text>
            <Text size="xs" c="dimmed">
              {t("create.once")}
            </Text>
            <Group gap="sm">
              <CopyButton text={created.token} label={t("create.copy")} />
              <Button
                component={Link}
                href="/tokens"
                variant="default"
                size="xs"
              >
                {t("create.back")}
              </Button>
            </Group>
          </Stack>
        </Alert>
      </EditorPage>
    );
  }

  return (
    <EditorPage
      title={t("create.title")}
      breadcrumbs={<TokenBreadcrumbs current={t("create.title")} />}
      width="form"
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection id="create-token" title={t("create.title")}>
            <FieldIssueSummary issues={issues} id="create-token-issues" />
            {error && (
              <Alert color="red" title={t("create.failed")} role="alert">
                {error}
              </Alert>
            )}
            <TextInput
              id={fieldAnchorId("name")}
              label={t("fields.name")}
              placeholder={t("fields.namePlaceholder")}
              autoComplete="off"
              value={draft.name}
              onChange={(event) =>
                setDraft({ ...draft, name: event.currentTarget.value })
              }
              error={issues.name}
              disabled={pending}
              required
            />
            <Box id={fieldAnchorId("scopes")}>
              <Checkbox.Group
                label={t("fields.scopes")}
                value={draft.scopes}
                onChange={(value) =>
                  setDraft({ ...draft, scopes: value as string[] })
                }
                error={issues.scopes}
              >
                <Group mt="xs" gap="md">
                  {TOKEN_SCOPES.map((scope) => (
                    <Checkbox
                      key={scope}
                      value={scope}
                      label={t(`scopes.${scope}`)}
                      disabled={pending}
                    />
                  ))}
                </Group>
              </Checkbox.Group>
            </Box>
            <TextInput
              id={fieldAnchorId("expiresInDays")}
              label={t("fields.expiresInDays")}
              description={t("fields.expiresHint")}
              placeholder={t("fields.expiresPlaceholder")}
              inputMode="numeric"
              autoComplete="off"
              value={draft.expiresInDays}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  expiresInDays: event.currentTarget.value,
                })
              }
              error={issues.expiresInDays}
              disabled={pending}
            />
          </FormSection>
          <StickyActionBar>
            <Group gap="sm">
              <Button type="submit" loading={pending}>
                {t("create.submit")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={() => router.push("/tokens")}
                disabled={pending}
              >
                {tCommon("cancel")}
              </Button>
            </Group>
          </StickyActionBar>
        </Stack>
      </form>
    </EditorPage>
  );
}
