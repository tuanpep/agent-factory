"use client";

import {
  Alert,
  Anchor,
  Button,
  Card,
  Group,
  Select,
  Stack,
  Text,
} from "@mantine/core";
import type { Registry } from "@xone/contracts/registry";
import { PageHeader } from "@xone/ui/components/page-header";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { SaveStatus } from "@/app/_components/save-status";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError, type MappedError } from "@/app/_lib/errors";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { isAdmin } from "@/app/_lib/roles";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  ceilingChanged,
  ceilingValue,
  policyOptions,
  validateCeilingValue,
} from "../_lib/ceiling";

type CeilingData = {
  ceiling: Registry.Ceiling;
  policies: Registry.Summary[];
};

const loadCeiling = async (): Promise<CeilingData> => {
  const [ceiling, policies] = await Promise.all([
    client.settings.ceiling(),
    client.registry.list({ kind: "policy" }),
  ]);
  return { ceiling, policies };
};

/** The policy that caps every agent's rules; both roles view, admins save. */
export function CeilingPage() {
  const t = useTranslations("Ceiling");
  const { user } = useAuth();
  const admin = isAdmin(user);
  const resource = useResource<CeilingData>("settings.ceiling", loadCeiling);
  const [picked, setPicked] = useState<string>();
  const [baseline, setBaseline] = useState<Registry.Ceiling>();
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<MappedError>();
  const [justSaved, setJustSaved] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  const data = resource.data;
  const current = baseline ?? data?.ceiling;
  const savedValue = ceilingValue(current);
  const value = picked ?? savedValue;
  const validation = validateCeilingValue(value);
  const valid = "input" in validation;
  const changed = ceilingChanged(current, value);
  const canSave = admin && changed && valid && !pending;
  const status = pending
    ? "saving"
    : justSaved
      ? "saved"
      : changed
        ? "dirty"
        : "clean";

  function reset() {
    setPicked(undefined);
    setBaseline(undefined);
    setIssues({});
    setError(undefined);
    setJustSaved(false);
  }

  function reload() {
    reset();
    resource.reload();
  }

  async function save() {
    setIssues({});
    setError(undefined);
    setJustSaved(false);
    const parsed = validateCeilingValue(value);
    if ("issues" in parsed) {
      setIssues(parsed.issues);
      if (formRef.current) {
        focusFirstInvalid(parsed.issues, formRef.current);
      }
      return;
    }
    const result = await runDetailed(() =>
      client.settings.setCeiling(parsed.input),
    );
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    setBaseline(result.value);
    setPicked(undefined);
    setIssues({});
    setError(undefined);
    setJustSaved(true);
    invalidate("settings.ceiling");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!admin || pending || !changed) return;
    void save();
  }

  return (
    <PageContainer variant="ceiling">
      <Stack gap="lg">
        <PageHeader title={t("title")} />
        <Card withBorder padding="md" radius="sm">
          {data === undefined ? (
            <LoadState
              error={
                resource.error === undefined
                  ? undefined
                  : errorMessage(resource.error)
              }
              onRetry={reload}
            />
          ) : (
            <form ref={formRef} onSubmit={submit} noValidate>
              <FormSection id="ceiling-form" title={t("cardTitle")}>
                <FieldIssueSummary issues={issues} id="ceiling-issues" />
                {error && (
                  <Alert color="red" title={t("failed")} role="alert">
                    <Stack gap="sm">
                      <Text size="sm">{error.message}</Text>
                      <Button
                        type="button"
                        variant="default"
                        size="xs"
                        w="fit-content"
                        onClick={reload}
                      >
                        {t("reload")}
                      </Button>
                    </Stack>
                  </Alert>
                )}
                <Select
                  id={fieldAnchorId("policyID")}
                  label={t("policy")}
                  description={t("hint")}
                  data={policyOptions(data.policies, value, t("fromSettings"))}
                  value={value}
                  onChange={(next) => {
                    setJustSaved(false);
                    setError(undefined);
                    setIssues({});
                    setPicked(next ?? "");
                  }}
                  allowDeselect={false}
                  disabled={!admin || pending}
                  error={issueAt(issues, "policyID")}
                />
                {admin ? (
                  <Group gap="sm">
                    <Button type="submit" loading={pending} disabled={!canSave}>
                      {t("save")}
                    </Button>
                    <SaveStatus state={status} />
                  </Group>
                ) : (
                  <Text size="sm" c="dimmed">
                    {t("viewOnly")}
                  </Text>
                )}
                <Anchor
                  component={Link}
                  href="/registry?kind=policy"
                  size="sm"
                  w="fit-content"
                >
                  {t("registryLink")}
                </Anchor>
              </FormSection>
            </form>
          )}
        </Card>
      </Stack>
    </PageContainer>
  );
}
