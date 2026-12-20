"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  Group,
  PasswordInput,
  SimpleGrid,
  Stack,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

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
import { readParam } from "@/app/_lib/list-search";
import { invalidate, useAction } from "@/app/_lib/use-request";
import { validateSecretPut } from "../_lib/secret-form";

/** Write-only secret form. The value is never read back from the server. */
export function SecretFormPage() {
  const t = useTranslations("Secrets");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const preset = readParam(searchParams, "name") ?? "";
  const [name, setName] = useState(preset);
  const [value, setValue] = useState("");
  const [revision, setRevision] = useState<number>();
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();
  const replacing = preset !== "";

  useEffect(() => {
    if (!preset) return;
    let live = true;
    client.secret
      .list()
      .then((secrets) => {
        const found = secrets.find((secret) => secret.name === preset);
        if (live && found) setRevision(found.revision);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [preset]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const found = validateSecretPut({ name, value });
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    const result = await runDetailed(() =>
      client.secret.put(found.name, {
        ...found.input,
        ...(revision === undefined ? {} : { revision }),
      }),
    );
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    setValue("");
    invalidate("secret.list");
    router.push("/secrets");
  }

  return (
    <EditorPage
      title={t(replacing ? "form.replaceTitle" : "form.title")}
      breadcrumbs={
        <Breadcrumbs>
          <Anchor component={Link} href="/secrets" size="sm">
            {t("title")}
          </Anchor>
          <span>{t(replacing ? "form.replaceTitle" : "form.title")}</span>
        </Breadcrumbs>
      }
      width="form"
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection
            id="secret-form"
            title={t(replacing ? "form.replaceTitle" : "form.title")}
          >
            <FieldIssueSummary issues={issues} id="secret-issues" />
            {error && (
              <Alert color="red" title={t("form.failed")} role="alert">
                {error}
              </Alert>
            )}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
              <TextInput
                id={fieldAnchorId("name")}
                label={t("fields.name")}
                placeholder={t("namePlaceholder")}
                autoComplete="off"
                value={name}
                onChange={(event) => setName(event.currentTarget.value)}
                error={issues.name}
                disabled={pending || replacing}
                required
              />
              <PasswordInput
                id={fieldAnchorId("value")}
                label={t("fields.value")}
                description={t("valueHint")}
                autoComplete="new-password"
                value={value}
                onChange={(event) => setValue(event.currentTarget.value)}
                error={issues.value}
                disabled={pending}
                required
              />
            </SimpleGrid>
          </FormSection>
          <StickyActionBar>
            <Group gap="sm">
              <Button type="submit" loading={pending}>
                {t("form.submit")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={() => {
                  setValue("");
                  router.push("/secrets");
                }}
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
