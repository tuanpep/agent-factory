"use client";

import {
  Badge,
  Box,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import { useTranslations } from "next-intl";

import { CollectionCard } from "@/app/_components/collection-card";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import type { Issues } from "@/app/_lib/issues";
import type {
  ApiSourceDraft,
  NativeSourceDraft,
  SourceDraft,
} from "../../_lib/toolbox-form";
import { CredentialsEditor } from "./sources-credentials";
import { LimitsGroup } from "./sources-limits";
import { NativeToolsField } from "./sources-native-tools";

export function SourceCard({
  source,
  index,
  issues,
  readOnly,
  secretNames,
  onUpdateApi,
  onUpdateNative,
  onRemove,
}: {
  source: SourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  secretNames: string[];
  onUpdateApi: (patch: Partial<ApiSourceDraft>) => void;
  onUpdateNative: (patch: Partial<NativeSourceDraft>) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Toolboxes");
  const at = `sources.${index}`;
  const title =
    source.name.trim() || t("sources.untitled", { count: index + 1 });
  const typeError = issues[`${at}.type`];

  return (
    <Box id={fieldAnchorId(at)} w="100%">
      <CollectionCard
        title={title}
        meta={
          <Badge
            variant="light"
            color={source.type === "api" ? "blue" : "gray"}
            size="sm"
          >
            {t(source.type === "api" ? "sources.api" : "sources.native")}
          </Badge>
        }
        removeLabel={t("sources.remove", { name: title })}
        onRemove={onRemove}
        removeDisabled={readOnly}
        defaultOpen
      >
        <Stack gap="md" style={{ flex: 1, minWidth: 0 }}>
          {typeError && (
            <Text size="sm" c="red" role="alert">
              {typeError}
            </Text>
          )}
          <SimpleGrid cols={{ base: 1, sm: 2 }}>
            <TextInput
              id={fieldAnchorId(`${at}.name`)}
              label={t("sources.name")}
              value={source.name}
              onChange={(event) => {
                const name = event.currentTarget.value;
                if (source.type === "api") onUpdateApi({ name });
                else onUpdateNative({ name });
              }}
              error={issues[`${at}.name`]}
              required
              readOnly={readOnly}
            />
            <TextInput
              id={fieldAnchorId(`${at}.id`)}
              label={t("sources.id")}
              description={t("sources.idHint")}
              value={source.id}
              onChange={(event) => {
                const id = event.currentTarget.value;
                if (source.type === "api") onUpdateApi({ id });
                else onUpdateNative({ id });
              }}
              error={issues[`${at}.id`]}
              required
              readOnly={readOnly}
              autoComplete="off"
            />
          </SimpleGrid>
          {source.type === "api" ? (
            <>
              <TextInput
                id={fieldAnchorId(`${at}.baseUrl`)}
                label={t("sources.baseUrl")}
                placeholder={t("sources.baseUrlPlaceholder")}
                value={source.baseUrl}
                onChange={(event) =>
                  onUpdateApi({ baseUrl: event.currentTarget.value })
                }
                error={issues[`${at}.baseUrl`]}
                required
                readOnly={readOnly}
                autoComplete="off"
              />
              <TagsInput
                id={fieldAnchorId(`${at}.allowHosts`)}
                label={t("sources.allowHosts")}
                description={t("sources.apiAllowHostsHint")}
                value={source.allowHosts}
                onChange={(allowHosts) => onUpdateApi({ allowHosts })}
                error={issues[`${at}.allowHosts`]}
                disabled={readOnly}
                clearable
              />
              <LimitsGroup
                source={source}
                index={index}
                issues={issues}
                readOnly={readOnly}
                onUpdate={onUpdateApi}
              />
              <CredentialsEditor
                source={source}
                index={index}
                issues={issues}
                readOnly={readOnly}
                secretNames={secretNames}
                onUpdate={onUpdateApi}
              />
            </>
          ) : (
            <>
              <NativeToolsField
                source={source}
                index={index}
                issues={issues}
                readOnly={readOnly}
                onUpdate={onUpdateNative}
              />
              <TagsInput
                id={fieldAnchorId(`${at}.allowHosts`)}
                label={t("sources.allowHosts")}
                description={t("sources.nativeAllowHostsHint")}
                value={source.allowHosts}
                onChange={(allowHosts) => onUpdateNative({ allowHosts })}
                error={issues[`${at}.allowHosts`]}
                disabled={readOnly}
                clearable
              />
            </>
          )}
        </Stack>
      </CollectionCard>
    </Box>
  );
}
