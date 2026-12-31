"use client";

import {
  Alert,
  Anchor,
  Breadcrumbs,
  Button,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import type { Auth } from "@xone/contracts/auth";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";

import { ConnectedApps } from "@/app/_components/connected-apps";
import { CopyButton } from "@/app/_components/copy-button";
import { EditorPage } from "@/app/_components/editor-page";
import { EmptyState } from "@/app/_components/empty-state";
import {
  FieldIssueSummary,
  fieldAnchorId,
  focusFirstInvalid,
} from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { LoadState } from "@/app/_components/load-state";
import { PageContainer } from "@/app/_components/page-container";
import { SaveStatus, type SaveState } from "@/app/_components/save-status";
import { StickyActionBar } from "@/app/_components/sticky-actions";
import { client } from "@/app/_lib/client";
import { errorMessage, mapError } from "@/app/_lib/errors";
import type { Issues } from "@/app/_lib/issues";
import { invalidate, useAction, useResource } from "@/app/_lib/use-request";
import {
  updateUserChanged,
  validateCreateUser,
  validateUpdateUser,
  type UpdateUserForm,
} from "../_lib/user-forms";

const loadUsers = () => client.user.list();

function UserBreadcrumbs({ current }: { current: string }) {
  const t = useTranslations("Users");
  return (
    <Breadcrumbs>
      <Anchor component={Link} href="/admin/users" size="sm">
        {t("title")}
      </Anchor>
      <span>{current}</span>
    </Breadcrumbs>
  );
}

function CreateUserForm() {
  const t = useTranslations("Users");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("contributor");
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const [issued, setIssued] = useState<{ name: string; link: string }>();
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();

  const roleOptions = [
    { value: "admin", label: t("roles.admin") },
    { value: "contributor", label: t("roles.contributor") },
  ];

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const found = validateCreateUser({ email, name, role });
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    setIssued(undefined);
    const result = await runDetailed(() => client.user.invite(found.input));
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    setError(undefined);
    setIssued({ name: result.value.user.name, link: result.value.link });
    invalidate("user.list");
  }

  return (
    <EditorPage
      title={t("create.title")}
      breadcrumbs={<UserBreadcrumbs current={t("create.title")} />}
      width="form"
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection id="create-user" title={t("create.title")}>
            <FieldIssueSummary issues={issues} id="create-user-issues" />
            {error && (
              <Alert color="red" title={t("create.failed")} role="alert">
                {error}
              </Alert>
            )}
            {issued && (
              <Alert color="green" role="status">
                <Stack gap={4}>
                  <Text size="sm">
                    {t("create.linkReady", { name: issued.name })}
                  </Text>
                  <Text
                    size="sm"
                    component="code"
                    style={{ wordBreak: "break-all", userSelect: "all" }}
                  >
                    {issued.link}
                  </Text>
                  <CopyButton text={issued.link} label={t("create.copyLink")} />
                </Stack>
              </Alert>
            )}
            <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="lg">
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
            </SimpleGrid>
          </FormSection>
          <StickyActionBar>
            <Group gap="sm">
              <Button type="submit" loading={pending}>
                {t("create.submit")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={() => router.push("/admin/users")}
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

function EditUserForm({ user }: { user: Auth.User }) {
  const t = useTranslations("Users");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const [draft, setDraft] = useState<UpdateUserForm>({
    name: user.name,
    role: user.role,
    disabled: user.disabled,
    approver: user.approver ?? user.role === "admin",
    region: user.region ?? "",
  });
  const [issues, setIssues] = useState<Issues>({});
  const [error, setError] = useState<string>();
  const [saveState, setSaveState] = useState<SaveState>("clean");
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, runDetailed } = useAction();
  const changed = updateUserChanged(user, draft);

  const roleOptions = [
    { value: "admin", label: t("roles.admin") },
    { value: "contributor", label: t("roles.contributor") },
  ];

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(undefined);
    const found = validateUpdateUser({
      ...draft,
      // Sent only when edited, so saving a name never clears or rewrites a region.
      region: draft.region === (user.region ?? "") ? undefined : draft.region,
    });
    if ("issues" in found) {
      setIssues(found.issues);
      if (formRef.current) focusFirstInvalid(found.issues, formRef.current);
      return;
    }
    setIssues({});
    setSaveState("saving");
    const result = await runDetailed(() =>
      client.user.update(user.id, found.input),
    );
    if ("failure" in result) {
      const mapped = mapError(result.failure);
      setIssues(mapped.issues);
      setError(mapped.message);
      setSaveState("error");
      if (formRef.current && Object.keys(mapped.issues).length > 0) {
        focusFirstInvalid(mapped.issues, formRef.current);
      }
      return;
    }
    invalidate("user.list");
    setSaveState("saved");
  }

  return (
    <EditorPage
      title={user.name}
      breadcrumbs={<UserBreadcrumbs current={user.name} />}
      width="form"
    >
      <form ref={formRef} onSubmit={submit} noValidate>
        <Stack gap="xl">
          <FormSection id="edit-user" title={t("editTitle")}>
            <FieldIssueSummary issues={issues} id="edit-user-issues" />
            {error && (
              <Alert color="red" title={t("edit.failed")} role="alert">
                {error}
              </Alert>
            )}
            <TextInput
              id={fieldAnchorId("name")}
              label={t("fields.name")}
              value={draft.name}
              onChange={(event) =>
                setDraft({ ...draft, name: event.currentTarget.value })
              }
              error={issues.name}
              disabled={pending}
              required
            />
            <Select
              id={fieldAnchorId("role")}
              label={t("fields.role")}
              data={roleOptions}
              value={draft.role}
              onChange={(value) =>
                setDraft({
                  ...draft,
                  role: value ?? "",
                  approver: value === "admin" ? true : draft.approver,
                })
              }
              allowDeselect={false}
              error={issues.role}
              disabled={pending}
              required
            />
            <Switch
              id={fieldAnchorId("approver")}
              label={t("fields.approver")}
              description={t("edit.approverHint")}
              checked={draft.approver}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  approver: event.currentTarget.checked,
                })
              }
              error={issues.approver}
              disabled={pending || draft.role === "admin"}
            />
            <TextInput
              id={fieldAnchorId("region")}
              label={t("fields.region")}
              description={t("edit.regionHint")}
              placeholder="eu"
              autoComplete="off"
              value={draft.region}
              onChange={(event) =>
                setDraft({ ...draft, region: event.currentTarget.value })
              }
              error={issues.region}
              disabled={pending}
            />
            <Switch
              id={fieldAnchorId("disabled")}
              label={t("fields.disabled")}
              description={t("edit.disableHint")}
              checked={draft.disabled}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  disabled: event.currentTarget.checked,
                })
              }
              error={issues.disabled}
              disabled={pending}
            />
          </FormSection>
          <StickyActionBar>
            <SaveStatus state={saveState} error={error} />
            <Group gap="sm">
              <Button
                type="submit"
                loading={pending}
                disabled={!changed || pending}
              >
                {tCommon("save")}
              </Button>
              <Button
                type="button"
                variant="default"
                onClick={() => router.push("/admin/users")}
                disabled={pending}
              >
                {tCommon("cancel")}
              </Button>
            </Group>
          </StickyActionBar>
        </Stack>
      </form>
      <ConnectedApps userID={user.id} />
    </EditorPage>
  );
}

export function UserCreatePage() {
  return <CreateUserForm />;
}

/** Loads the account from `user.list` because the API has no user get-by-id. */
export function UserEditPage({ id }: { id: string }) {
  const t = useTranslations("Users");
  const resource = useResource<Auth.User[]>("user.list", loadUsers);

  if (resource.data !== undefined) {
    const user = resource.data.find((entry) => entry.id === id);
    if (!user) {
      return (
        <PageContainer variant="form">
          <EmptyState
            tone="notFound"
            title={t("notFound.title")}
            action={{ label: t("notFound.back"), href: "/admin/users" }}
          />
        </PageContainer>
      );
    }
    return <EditUserForm key={user.id} user={user} />;
  }
  return (
    <PageContainer variant="form">
      <LoadState
        error={
          resource.error === undefined
            ? undefined
            : errorMessage(resource.error)
        }
        onRetry={resource.reload}
      />
    </PageContainer>
  );
}
