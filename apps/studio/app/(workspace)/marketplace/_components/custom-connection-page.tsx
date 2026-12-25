"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  Group,
  Select,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import type { Marketplace } from "@xone/contracts/marketplace";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";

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
  emptyCustomForm,
  prefixFromName,
  validateCustomForm,
  type CustomForm,
} from "../_lib/custom-form";

export function CustomConnectionPage() {
  const t = useTranslations("Marketplace");
  const tCommon = useTranslations("Common");
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();
  const [form, setForm] = useState<CustomForm>(emptyCustomForm);
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const [added, setAdded] = useState<Marketplace.Added>();

  function update(patch: Partial<CustomForm>) {
    setForm((last) => {
      const next = { ...last, ...patch };
      if (patch.name !== undefined && last.prefix === prefixFromName(last.name))
        next.prefix = prefixFromName(patch.name);
      return next;
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setError(undefined);
    const found = validateCustomForm(form);
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    const result = await runDetailed(() =>
      client.marketplace.custom(found.input),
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
    setAdded(result.value);
    invalidate("toolbox");
  }

  return (
    <EditorPage
      width="form"
      title={t("customTitle")}
      breadcrumbs={
        <Breadcrumbs>
          <Anchor component={Link} href="/marketplace" size="sm">
            {t("title")}
          </Anchor>
          <span>{t("customTitle")}</span>
        </Breadcrumbs>
      }
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection id="custom-connection" title={t("customTitle")}>
            <FieldIssueSummary issues={issues} id="custom-issues" />
            {error && (
              <Alert color="red" role="alert">
                {error}
              </Alert>
            )}
            {added && (
              <Alert color="teal" role="status" title={t("added")}>
                <Stack gap="xs">
                  <Text size="sm">{t("unpublished")}</Text>
                  <Group gap="md">
                    <Anchor
                      component={Link}
                      href={`/toolboxes/${added.toolbox.id}`}
                      size="sm"
                    >
                      {t("openToolbox")}
                    </Anchor>
                    {(added.toolbox.spec.auth?.length ?? 0) > 0 && (
                      <Anchor
                        component={Link}
                        href={`/connections/new?toolbox=${added.toolbox.id}`}
                        size="sm"
                      >
                        {t("connect")}
                      </Anchor>
                    )}
                  </Group>
                </Stack>
              </Alert>
            )}
            <Select
              label={t("kind")}
              data={[
                { value: "api", label: t("kindApi") },
                { value: "mcp", label: t("kindMcp") },
              ]}
              value={form.kind}
              onChange={(kind) => {
                if (kind === "api" || kind === "mcp") update({ kind });
              }}
              allowDeselect={false}
              disabled={pending}
            />
            <TextInput
              id={fieldAnchorId("name")}
              label={t("name")}
              value={form.name}
              onChange={(event) => update({ name: event.currentTarget.value })}
              error={issues.name}
              disabled={pending}
              required
            />
            <TextInput
              id={fieldAnchorId("prefix")}
              label={t("prefix")}
              value={form.prefix}
              onChange={(event) =>
                update({ prefix: event.currentTarget.value })
              }
              error={issues.prefix}
              disabled={pending}
              required
            />
            <TextInput
              id={fieldAnchorId("description")}
              label={t("description")}
              value={form.description}
              onChange={(event) =>
                update({ description: event.currentTarget.value })
              }
              error={issues.description}
              disabled={pending}
            />
            {form.kind === "api" ? (
              <>
                <TextInput
                  id={fieldAnchorId("baseUrl")}
                  label={t("baseUrl")}
                  value={form.baseUrl}
                  onChange={(event) =>
                    update({ baseUrl: event.currentTarget.value })
                  }
                  error={issues.baseUrl}
                  disabled={pending}
                  required
                />
                <TextInput
                  id={fieldAnchorId("operationName")}
                  label={t("operationName")}
                  value={form.operationName}
                  onChange={(event) =>
                    update({ operationName: event.currentTarget.value })
                  }
                  error={issues.operationName}
                  disabled={pending}
                  required
                />
                <TextInput
                  id={fieldAnchorId("operationDescription")}
                  label={t("operationDescription")}
                  value={form.operationDescription}
                  onChange={(event) =>
                    update({
                      operationDescription: event.currentTarget.value,
                    })
                  }
                  error={issues.operationDescription}
                  disabled={pending}
                  required
                />
                <Select
                  id={fieldAnchorId("method")}
                  label={t("method")}
                  data={["GET", "POST", "PUT", "PATCH", "DELETE"]}
                  value={form.method}
                  onChange={(method) => {
                    if (
                      method === "GET" ||
                      method === "POST" ||
                      method === "PUT" ||
                      method === "PATCH" ||
                      method === "DELETE"
                    )
                      update({ method });
                  }}
                  allowDeselect={false}
                  disabled={pending}
                />
                <TextInput
                  id={fieldAnchorId("path")}
                  label={t("path")}
                  value={form.path}
                  onChange={(event) =>
                    update({ path: event.currentTarget.value })
                  }
                  error={issues.path}
                  disabled={pending}
                  required
                />
                <Select
                  label={t("auth")}
                  description={t("authHint")}
                  data={[
                    { value: "none", label: t("authNone") },
                    { value: "bearer", label: t("authBearer") },
                    { value: "apiKey", label: t("authApiKey") },
                  ]}
                  value={form.auth}
                  onChange={(auth) => {
                    if (
                      auth === "none" ||
                      auth === "bearer" ||
                      auth === "apiKey"
                    )
                      update({ auth });
                  }}
                  allowDeselect={false}
                  disabled={pending}
                />
                {form.auth === "apiKey" && (
                  <>
                    <TextInput
                      id={fieldAnchorId("auth.name")}
                      label={t("apiKeyName")}
                      value={form.apiKeyName}
                      onChange={(event) =>
                        update({ apiKeyName: event.currentTarget.value })
                      }
                      error={issues["auth.name"]}
                      disabled={pending}
                      required
                    />
                    <Select
                      label={t("apiKeyIn")}
                      data={[
                        { value: "header", label: t("apiKeyHeader") },
                        { value: "query", label: t("apiKeyQuery") },
                      ]}
                      value={form.apiKeyIn}
                      onChange={(apiKeyIn) => {
                        if (apiKeyIn === "header" || apiKeyIn === "query")
                          update({ apiKeyIn });
                      }}
                      allowDeselect={false}
                      disabled={pending}
                    />
                  </>
                )}
              </>
            ) : (
              <TextInput
                id={fieldAnchorId("url")}
                label={t("url")}
                value={form.url}
                onChange={(event) => update({ url: event.currentTarget.value })}
                error={issues.url}
                disabled={pending}
                required
              />
            )}
          </FormSection>
          <StickyActionBar>
            <Group gap="sm">
              <Button type="submit" loading={pending}>
                {t("create")}
              </Button>
              <Button
                component={Link}
                href="/marketplace"
                variant="default"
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
