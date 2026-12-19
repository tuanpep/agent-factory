"use client";

import {
  Autocomplete,
  Badge,
  Box,
  Button,
  Checkbox,
  Code,
  Collapse,
  Group,
  NumberInput,
  Select,
  SimpleGrid,
  Stack,
  TagsInput,
  Text,
  TextInput,
} from "@mantine/core";
import { Toolbox } from "@xone/contracts/toolbox";
import { IconChevronDown, IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";

import { CollectionCard } from "@/app/_components/collection-card";
import { CollectionEditor } from "@/app/_components/collection-editor";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { FormSection } from "@/app/_components/form-section";
import { PairsEditor } from "@/app/_components/pairs-editor";
import type { Issues } from "@/app/_lib/issues";
import { McpSourceActions } from "./mcp-source-actions";
import { OpenApiSourceDetails } from "./openapi-source";
import {
  emptyCredential,
  newApiSource,
  newMcpSource,
  newNativeSource,
  type ApiSourceDraft,
  type CredentialDraft,
  type LimitsDraft,
  type McpSourceDraft,
  type NativeSourceDraft,
  type OpenApiSourceDraft,
  type SourceDraft,
} from "../../_lib/toolbox-form";

function credentialTitle(
  credential: CredentialDraft,
  index: number,
  t: (key: string, values?: Record<string, string | number>) => string,
): string {
  const name =
    credential.secret || t("credentials.untitled", { count: index + 1 });
  return `${name} → ${credential.header || "?"} @ ${credential.host || t("credentials.unsetHost")}`;
}

function LimitsGroup({
  source,
  index,
  issues,
  readOnly,
  onUpdate,
}: {
  source: LimitsDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  onUpdate: (patch: Partial<LimitsDraft>) => void;
}) {
  const t = useTranslations("Toolboxes.limits");
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  const at = `sources.${index}.limits`;

  return (
    <Stack gap="xs">
      <Button
        type="button"
        variant="subtle"
        size="xs"
        w="fit-content"
        px={0}
        leftSection={
          <IconChevronDown
            size={16}
            aria-hidden
            style={{ transform: open ? "rotate(0deg)" : "rotate(-90deg)" }}
          />
        }
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => setOpen((value) => !value)}
      >
        {t("title")}
      </Button>
      <Collapse
        expanded={open}
        id={bodyId}
        transitionDuration={0}
        keepMounted={false}
      >
        <SimpleGrid cols={{ base: 1, sm: 2 }} pt="xs">
          <NumberInput
            id={fieldAnchorId(`${at}.timeoutMs`)}
            label={t("timeoutMs")}
            value={source.timeoutMs}
            onChange={(timeoutMs) => onUpdate({ timeoutMs })}
            min={1}
            allowDecimal={false}
            error={issues[`${at}.timeoutMs`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.maxRequestBytes`)}
            label={t("maxRequestBytes")}
            value={source.maxRequestBytes}
            onChange={(maxRequestBytes) => onUpdate({ maxRequestBytes })}
            min={1}
            allowDecimal={false}
            error={issues[`${at}.maxRequestBytes`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.maxResponseBytes`)}
            label={t("maxResponseBytes")}
            value={source.maxResponseBytes}
            onChange={(maxResponseBytes) => onUpdate({ maxResponseBytes })}
            min={1}
            allowDecimal={false}
            error={issues[`${at}.maxResponseBytes`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.maxRedirects`)}
            label={t("maxRedirects")}
            value={source.maxRedirects}
            onChange={(maxRedirects) => onUpdate({ maxRedirects })}
            min={0}
            allowDecimal={false}
            error={issues[`${at}.maxRedirects`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.retries`)}
            label={t("retries")}
            description={t("retriesHint")}
            value={source.retries}
            onChange={(retries) => onUpdate({ retries })}
            min={0}
            allowDecimal={false}
            error={issues[`${at}.retries`]}
            disabled={readOnly}
          />
          <NumberInput
            id={fieldAnchorId(`${at}.rateLimitPerMinute`)}
            label={t("rateLimitPerMinute")}
            description={t("rateLimitHint")}
            value={source.rateLimitPerMinute}
            onChange={(rateLimitPerMinute) => onUpdate({ rateLimitPerMinute })}
            min={0}
            allowDecimal={false}
            error={issues[`${at}.rateLimitPerMinute`]}
            disabled={readOnly}
          />
        </SimpleGrid>
      </Collapse>
    </Stack>
  );
}

function NativeToolsField({
  source,
  index,
  issues,
  readOnly,
  onUpdate,
}: {
  source: NativeSourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  onUpdate: (patch: Partial<NativeSourceDraft>) => void;
}) {
  const t = useTranslations("Toolboxes");
  const path = `sources.${index}.tools`;

  return (
    <Checkbox.Group
      id={fieldAnchorId(path)}
      label={t("sources.nativeTools")}
      value={source.tools}
      onChange={(values) => onUpdate({ tools: values as Toolbox.NativeTool[] })}
      error={issues[path]}
      disabled={readOnly}
    >
      <Stack gap="xs" mt="xs">
        {Toolbox.NATIVE_TOOLS.map((tool) => (
          <Checkbox
            key={tool}
            value={tool}
            label={tool}
            description={t(`nativeTools.${tool}`)}
          />
        ))}
      </Stack>
    </Checkbox.Group>
  );
}

function CredentialsEditor({
  source,
  index,
  issues,
  readOnly,
  secretNames,
  onUpdate,
}: {
  source: { credentials: CredentialDraft[] };
  index: number;
  issues: Issues;
  readOnly: boolean;
  secretNames: string[];
  onUpdate: (patch: { credentials: CredentialDraft[] }) => void;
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

function McpSourceFields({
  source,
  index,
  issues,
  readOnly,
  toolboxID,
  expectedDraftVersion,
  dirty,
  onUpdate,
  onSynced,
  onConflict,
}: {
  source: McpSourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  toolboxID?: string;
  expectedDraftVersion?: number;
  dirty: boolean;
  onUpdate: (patch: Partial<McpSourceDraft>) => void;
  onSynced: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
}) {
  const t = useTranslations("Toolboxes");
  const at = `sources.${index}`;

  return (
    <>
      <TextInput
        id={fieldAnchorId(`${at}.transport.url`)}
        label={t("sources.mcpUrl")}
        description={t("sources.mcpUrlHint")}
        placeholder={t("sources.mcpUrlPlaceholder")}
        value={source.url}
        onChange={(event) => onUpdate({ url: event.currentTarget.value })}
        error={issues[`${at}.transport.url`]}
        required
        readOnly={readOnly}
        autoComplete="off"
      />
      <Stack gap="xs">
        <Text size="sm" fw={500}>
          {t("sources.mcpHeaders")}
        </Text>
        <PairsEditor
          id={fieldAnchorId(`${at}.transport.headers`)}
          label={t("sources.mcpHeaders")}
          value={source.headers}
          onChange={(headers) => onUpdate({ headers })}
          error={issues[`${at}.transport.headers`]}
          disabled={readOnly}
        />
        <Text size="xs" c="dimmed">
          {t("sources.mcpHeadersHint")} <Code>{`\${env:NAME}`}</Code>
        </Text>
      </Stack>
      <TagsInput
        id={fieldAnchorId(`${at}.tools`)}
        label={t("sources.mcpTools")}
        description={t("sources.mcpToolsHint")}
        placeholder={t("sources.mcpToolsPlaceholder")}
        value={source.tools ?? []}
        onChange={(tools) =>
          onUpdate({ tools: tools.length > 0 ? tools : undefined })
        }
        error={issues[`${at}.tools`]}
        disabled={readOnly}
        clearable
      />
      {!readOnly && (
        <McpSourceActions
          toolboxID={toolboxID}
          expectedDraftVersion={expectedDraftVersion}
          sourceID={source.id}
          dirty={dirty}
          onSynced={onSynced}
          onConflict={onConflict}
        />
      )}
    </>
  );
}

function SourceCard({
  source,
  index,
  issues,
  readOnly,
  secretNames,
  toolboxID,
  expectedDraftVersion,
  dirty,
  onUpdateApi,
  onUpdateOpenApi,
  onUpdateNative,
  onUpdateMcp,
  onSynced,
  onConflict,
  onRemove,
}: {
  source: SourceDraft;
  index: number;
  issues: Issues;
  readOnly: boolean;
  secretNames: string[];
  toolboxID?: string;
  expectedDraftVersion?: number;
  dirty: boolean;
  onUpdateApi: (patch: Partial<ApiSourceDraft>) => void;
  onUpdateOpenApi: (patch: Partial<OpenApiSourceDraft>) => void;
  onUpdateNative: (patch: Partial<NativeSourceDraft>) => void;
  onUpdateMcp: (patch: Partial<McpSourceDraft>) => void;
  onSynced: (detail: Toolbox.Detail) => void;
  onConflict: (conflict: Toolbox.Conflict) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("Toolboxes");
  const at = `sources.${index}`;
  const title =
    source.name.trim() || t("sources.untitled", { count: index + 1 });
  const typeError = issues[`${at}.type`];
  const badgeColor =
    source.type === "api"
      ? "blue"
      : source.type === "openapi"
        ? "teal"
        : source.type === "mcp"
          ? "violet"
          : "gray";
  const badgeLabel =
    source.type === "api"
      ? "sources.api"
      : source.type === "openapi"
        ? "sources.openapi"
        : source.type === "mcp"
          ? "sources.mcp"
          : "sources.native";

  return (
    <Box id={fieldAnchorId(at)} w="100%">
      <CollectionCard
        title={title}
        meta={
          <Badge variant="light" color={badgeColor} size="sm">
            {t(badgeLabel)}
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
                else if (source.type === "openapi") onUpdateOpenApi({ name });
                else if (source.type === "mcp") onUpdateMcp({ name });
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
                else if (source.type === "openapi") onUpdateOpenApi({ id });
                else if (source.type === "mcp") onUpdateMcp({ id });
                else onUpdateNative({ id });
              }}
              error={issues[`${at}.id`]}
              required
              readOnly={readOnly}
              autoComplete="off"
            />
          </SimpleGrid>
          {source.type === "native" ? (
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
          ) : source.type === "mcp" ? (
            <McpSourceFields
              source={source}
              index={index}
              issues={issues}
              readOnly={readOnly}
              toolboxID={toolboxID}
              expectedDraftVersion={expectedDraftVersion}
              dirty={dirty}
              onUpdate={onUpdateMcp}
              onSynced={onSynced}
              onConflict={onConflict}
            />
          ) : (
            <>
              <TextInput
                id={fieldAnchorId(`${at}.baseUrl`)}
                label={t("sources.baseUrl")}
                placeholder={t("sources.baseUrlPlaceholder")}
                value={source.baseUrl}
                onChange={(event) => {
                  const baseUrl = event.currentTarget.value;
                  if (source.type === "openapi") onUpdateOpenApi({ baseUrl });
                  else onUpdateApi({ baseUrl });
                }}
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
                onChange={(allowHosts) => {
                  if (source.type === "openapi")
                    onUpdateOpenApi({ allowHosts });
                  else onUpdateApi({ allowHosts });
                }}
                error={issues[`${at}.allowHosts`]}
                disabled={readOnly}
                clearable
              />
              <LimitsGroup
                source={source}
                index={index}
                issues={issues}
                readOnly={readOnly}
                onUpdate={(patch) => {
                  if (source.type === "openapi") onUpdateOpenApi(patch);
                  else onUpdateApi(patch);
                }}
              />
              <CredentialsEditor
                source={source}
                index={index}
                issues={issues}
                readOnly={readOnly}
                secretNames={secretNames}
                onUpdate={(patch) => {
                  if (source.type === "openapi") onUpdateOpenApi(patch);
                  else onUpdateApi(patch);
                }}
              />
              {source.type === "openapi" && (
                <OpenApiSourceDetails
                  source={source}
                  index={index}
                  issues={issues}
                  readOnly={readOnly}
                  toolboxID={toolboxID}
                  expectedDraftVersion={expectedDraftVersion}
                  dirty={dirty}
                  onUpdate={onUpdateOpenApi}
                  onSynced={onSynced}
                  onConflict={onConflict}
                />
              )}
            </>
          )}
        </Stack>
      </CollectionCard>
    </Box>
  );
}

export function SourcesPanel({
  sources,
  issues,
  readOnly,
  secretNames,
  toolboxID,
  expectedDraftVersion,
  dirty = false,
  onSynced = () => undefined,
  onConflict = () => undefined,
  onChange,
}: {
  sources: SourceDraft[];
  issues: Issues;
  readOnly: boolean;
  secretNames: string[];
  toolboxID?: string;
  expectedDraftVersion?: number;
  dirty?: boolean;
  onSynced?: (detail: Toolbox.Detail) => void;
  onConflict?: (conflict: Toolbox.Conflict) => void;
  onChange: (sources: SourceDraft[]) => void;
}) {
  const t = useTranslations("Toolboxes");

  function updateApi(index: number, patch: Partial<ApiSourceDraft>) {
    onChange(
      sources.map((source, at) =>
        at === index && source.type === "api"
          ? { ...source, ...patch }
          : source,
      ),
    );
  }

  function updateOpenApi(index: number, patch: Partial<OpenApiSourceDraft>) {
    onChange(
      sources.map((source, at) =>
        at === index && source.type === "openapi"
          ? { ...source, ...patch }
          : source,
      ),
    );
  }

  function updateNative(index: number, patch: Partial<NativeSourceDraft>) {
    onChange(
      sources.map((source, at) =>
        at === index && source.type === "native"
          ? { ...source, ...patch }
          : source,
      ),
    );
  }

  function updateMcp(index: number, patch: Partial<McpSourceDraft>) {
    onChange(
      sources.map((source, at) =>
        at === index && source.type === "mcp"
          ? { ...source, ...patch }
          : source,
      ),
    );
  }

  return (
    <FormSection
      id="sources"
      title={t("sources.title")}
      actions={
        <Group gap="xs">
          <Button
            type="button"
            variant="default"
            size="sm"
            leftSection={<IconPlus size={16} aria-hidden />}
            onClick={() =>
              onChange([
                ...sources,
                newApiSource(sources.map((source) => source.id)),
              ])
            }
            disabled={readOnly}
          >
            {t("sources.addApi")}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            leftSection={<IconPlus size={16} aria-hidden />}
            onClick={() =>
              onChange([
                ...sources,
                newNativeSource(sources.map((source) => source.id)),
              ])
            }
            disabled={readOnly}
          >
            {t("sources.addNative")}
          </Button>
          <Button
            type="button"
            variant="default"
            size="sm"
            leftSection={<IconPlus size={16} aria-hidden />}
            onClick={() =>
              onChange([
                ...sources,
                newMcpSource(sources.map((source) => source.id)),
              ])
            }
            disabled={readOnly}
          >
            {t("sources.addMcp")}
          </Button>
        </Group>
      }
    >
      {sources.length === 0 ? (
        <Stack gap={4} py="md">
          <Text fw={600}>{t("sources.emptyTitle")}</Text>
        </Stack>
      ) : (
        <Stack gap="sm">
          {sources.map((source, index) => (
            <SourceCard
              key={index}
              source={source}
              index={index}
              issues={issues}
              readOnly={readOnly}
              secretNames={secretNames}
              toolboxID={toolboxID}
              expectedDraftVersion={expectedDraftVersion}
              dirty={dirty}
              onUpdateApi={(patch) => updateApi(index, patch)}
              onUpdateOpenApi={(patch) => updateOpenApi(index, patch)}
              onUpdateNative={(patch) => updateNative(index, patch)}
              onUpdateMcp={(patch) => updateMcp(index, patch)}
              onSynced={onSynced}
              onConflict={onConflict}
              onRemove={() => onChange(sources.filter((_, at) => at !== index))}
            />
          ))}
        </Stack>
      )}
    </FormSection>
  );
}
