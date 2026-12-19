"use client";

import {
  Autocomplete,
  Badge,
  Box,
  Select,
  SimpleGrid,
  Stack,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";

import { CollectionCard } from "@/app/_components/collection-card";
import { CollectionEditor } from "@/app/_components/collection-editor";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import type { Issues } from "@/app/_lib/issues";
import {
  credentialTitle,
  emptyCredential,
  type ApiSourceDraft,
  type CredentialDraft,
} from "../../_lib/toolbox-form";

export function CredentialsEditor({
  source,
  index,
  issues,
  readOnly,
  secretNames,
  onUpdate,
}: {
  source: ApiSourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  secretNames: string[];
  onUpdate: (patch: Partial<ApiSourceDraft>) => void;
}) {
  const t = useTranslations("Toolboxes");

  function updateCredential(
    credentialIndex: number,
    patch: Partial<CredentialDraft>,
  ) {
    onUpdate({
      credentials: source.credentials.map((credential, at) =>
        at === credentialIndex ? { ...credential, ...patch } : credential,
      ),
    });
  }

  function addCredential() {
    onUpdate({ credentials: [...source.credentials, emptyCredential()] });
  }

  function removeCredential(credentialIndex: number) {
    onUpdate({
      credentials: source.credentials.filter((_, at) => at !== credentialIndex),
    });
  }

  return (
    <CollectionEditor
      title={t("credentials.title")}
      description={t("credentials.description")}
      isEmpty={source.credentials.length === 0}
      addLabel={t("credentials.add")}
      onAdd={addCredential}
      addDisabled={readOnly}
      emptyTitle={t("credentials.emptyTitle")}
      emptyDescription={t("credentials.emptyDescription")}
    >
      {source.credentials.map((credential, credentialIndex) => {
        const at = `sources.${index}.credentials.${credentialIndex}`;
        const title = credentialTitle(credential, credentialIndex, t);
        return (
          <Box key={credentialIndex} id={fieldAnchorId(at)} w="100%">
            <CollectionCard
              title={title}
              meta={
                <Badge variant="light" color="gray" size="sm">
                  {credential.scheme}
                </Badge>
              }
              removeLabel={t("credentials.remove", { name: title })}
              onRemove={() => removeCredential(credentialIndex)}
              removeDisabled={readOnly}
              defaultOpen
            >
              <Stack gap="sm" style={{ flex: 1, minWidth: 0 }}>
                <Autocomplete
                  id={fieldAnchorId(`${at}.secret`)}
                  label={t("credentials.secret")}
                  description={t("credentials.secretHint")}
                  placeholder={t("credentials.secretPlaceholder")}
                  data={secretNames}
                  value={credential.secret}
                  onChange={(secret) =>
                    updateCredential(credentialIndex, { secret })
                  }
                  error={issues[`${at}.secret`]}
                  disabled={readOnly}
                />
                <SimpleGrid cols={{ base: 1, sm: 2 }}>
                  <TextInput
                    id={fieldAnchorId(`${at}.header`)}
                    label={t("credentials.header")}
                    placeholder={t("credentials.headerPlaceholder")}
                    value={credential.header}
                    onChange={(event) =>
                      updateCredential(credentialIndex, {
                        header: event.currentTarget.value,
                      })
                    }
                    error={issues[`${at}.header`]}
                    readOnly={readOnly}
                  />
                  <TextInput
                    id={fieldAnchorId(`${at}.prefix`)}
                    label={t("credentials.prefix")}
                    placeholder={t("credentials.prefixPlaceholder")}
                    value={credential.prefix}
                    onChange={(event) =>
                      updateCredential(credentialIndex, {
                        prefix: event.currentTarget.value,
                      })
                    }
                    error={issues[`${at}.prefix`]}
                    readOnly={readOnly}
                  />
                  <TextInput
                    id={fieldAnchorId(`${at}.host`)}
                    label={t("credentials.host")}
                    placeholder={t("credentials.hostPlaceholder")}
                    value={credential.host}
                    onChange={(event) =>
                      updateCredential(credentialIndex, {
                        host: event.currentTarget.value,
                      })
                    }
                    error={issues[`${at}.host`]}
                    readOnly={readOnly}
                  />
                  <Select
                    id={fieldAnchorId(`${at}.scheme`)}
                    label={t("credentials.scheme")}
                    data={[
                      { value: "https", label: "https" },
                      { value: "http", label: "http" },
                    ]}
                    value={credential.scheme}
                    onChange={(value) => {
                      if (value === "http" || value === "https")
                        updateCredential(credentialIndex, { scheme: value });
                    }}
                    error={issues[`${at}.scheme`]}
                    allowDeselect={false}
                    disabled={readOnly}
                  />
                </SimpleGrid>
              </Stack>
            </CollectionCard>
          </Box>
        );
      })}
    </CollectionEditor>
  );
}
