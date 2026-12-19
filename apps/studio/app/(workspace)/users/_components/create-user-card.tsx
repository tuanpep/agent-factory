"use client";

import {
  Alert,
  Button,
  Card,
  Group,
  PasswordInput,
  Select,
  SimpleGrid,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";

import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { client } from "@/app/_lib/client";
import { mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { useAction } from "@/app/_lib/use-request";
import { validateCreateUser } from "../_lib/user-forms";

export function CreateUserCard({
  onStart,
  onCreated,
}: {
  onStart: () => void;
  onCreated: (name: string) => void;
}) {
  const t = useTranslations("Users");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("contributor");
  const [password, setPassword] = useState("");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  const roleOptions = [
    { value: "admin", label: t("roles.admin") },
    { value: "contributor", label: t("roles.contributor") },
  ];

  function clearForm() {
    setEmail("");
    setName("");
    setRole("contributor");
    setPassword("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    onStart();
    setError(undefined);
    const found = validateCreateUser({ email, name, role, password });
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    const result = await runDetailed(() => client.user.create(found.input));
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    clearForm();
    onCreated(found.input.name);
  }

  return (
    <Card withBorder padding="md" radius="sm" w="100%" maw={760}>
      <form ref={formRef} onSubmit={submit} noValidate>
        <FormSection id="create-user" title={t("create.title")}>
          <FieldIssueSummary issues={issues} id="create-user-issues" />
          {error && (
            <Alert color="red" title={t("create.failed")} role="alert">
              {error}
            </Alert>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <TextInput
              id={fieldAnchorId("email")}
              label={t("fields.email")}
              type="email"
              autoComplete="off"
              value={email}
              onChange={(event) => setEmail(event.currentTarget.value)}
              error={issues.email}
              disabled={pending}
              required
            />
            <TextInput
              id={fieldAnchorId("name")}
              label={t("fields.name")}
              autoComplete="off"
              value={name}
              onChange={(event) => setName(event.currentTarget.value)}
              error={issues.name}
              disabled={pending}
              required
            />
            <Select
              id={fieldAnchorId("role")}
              label={t("fields.role")}
              data={roleOptions}
              value={role}
              onChange={(value) => setRole(value ?? "")}
              error={issues.role}
              allowDeselect={false}
              disabled={pending}
              required
            />
            <PasswordInput
              id={fieldAnchorId("password")}
              label={t("fields.password")}
              description={t("passwordHint")}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.currentTarget.value)}
              error={issues.password}
              disabled={pending}
              required
            />
          </SimpleGrid>
          <Group gap="sm">
            <Button type="submit" loading={pending}>
              {t("create.submit")}
            </Button>
          </Group>
        </FormSection>
      </form>
    </Card>
  );
}
