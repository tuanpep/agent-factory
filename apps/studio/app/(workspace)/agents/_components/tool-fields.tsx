"use client";

import {
  Anchor,
  Badge,
  Box,
  Button,
  Group,
  MultiSelect,
  Select,
  SimpleGrid,
  Stack,
  Switch,
  TagsInput,
  Text,
} from "@mantine/core";
import type { Toolbox } from "@xone/contracts/toolbox";
import { IconPlus } from "@tabler/icons-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback } from "react";

import { CollectionCard } from "@/app/_components/collection-card";
import { fieldAnchorId } from "@/app/_components/field-issue-summary";
import { client } from "@/app/_lib/client";
import { issueAt, type Issues } from "@/app/_lib/issues";
import { useResource } from "@/app/_lib/use-request";
import type { AuthModeDraft, ToolDraft } from "../_lib/agent-form";
import {
  baseForMode,
  formatSelector,
  parseVersionSelector,
  resolveVersionSelector,
  selectorFor,
  versionTargets,
  type VersionMode,
} from "../_lib/version-range";

function authModeDraft(value: string): AuthModeDraft {
  if (value === "per-user") return "per-user";
  if (value === "per-user-shared") return "per-user-shared";
  if (value === "agent") return "agent";
  return "shared";
}

function ToolboxAuthModes({
  auth,
  index,
  toolboxID,
  version,
  issues,
  disabled,
  onChange,
}: {
  auth?: Record<string, AuthModeDraft>;
  index: number;
  toolboxID: string;
  version?: ToolDraft["version"];
  issues?: Issues;
  disabled?: boolean;
  onChange: (auth: Record<string, AuthModeDraft>) => void;
}) {
  const t = useTranslations("Agents");
  const loadVersion = useCallback(async () => {
    if (version === undefined) return undefined;
    if (typeof version === "number")
      return client.toolbox.version(toolboxID, version);
    const versions = await client.toolbox.versions(toolboxID);
    const resolved = resolveVersionSelector(version, versions);
    return resolved === undefined
      ? undefined
      : client.toolbox.version(toolboxID, resolved.build);
  }, [toolboxID, version]);
  const detail = useResource(
    `toolbox.version:${toolboxID}:${version ?? "unset"}`,
    loadVersion,
  );

  if (version === undefined) return null;
  if (detail.error)
    return (
      <Text size="xs" c="red">
        {t("authMode.loadFailed")}
      </Text>
    );
  if (!detail.data)
    return (
      <Text size="xs" c="dimmed">
        {t("authMode.loading")}
      </Text>
    );

  const schemes = detail.data.spec.auth ?? [];
  const names = [
    ...new Set([
      ...schemes.map((scheme) => scheme.id),
      ...Object.keys(auth ?? {}),
    ]),
  ];
  if (names.length === 0)
    return (
      <Text size="xs" c="dimmed">
        {t("authMode.noSchemes")}
      </Text>
    );

  return (
    <Stack gap="xs">
      <Text size="sm" fw={500}>
        {t("authMode.title")}
      </Text>
      <Text size="xs" c="dimmed">
        {t("authMode.hint")}
      </Text>
      {names.map((schemeID) => {
        const scheme = schemes.find((item) => item.id === schemeID);
        const clientCredentials =
          scheme?.type === "oauth2" && scheme.flow === "clientCredentials";
        const options = clientCredentials
          ? [{ value: "shared", label: t("authMode.shared") }]
          : [
              { value: "shared", label: t("authMode.shared") },
              { value: "per-user", label: t("authMode.perUser") },
              {
                value: "per-user-shared",
                label: t("authMode.perUserShared"),
              },
              { value: "agent", label: t("authMode.agent") },
            ];
        const value = auth?.[schemeID] ?? "shared";
        return (
          <Select
            key={schemeID}
            id={fieldAnchorId(`tools.${index}.auth.${schemeID}`)}
            label={schemeID}
            description={
              clientCredentials
                ? t("authMode.clientCredentialsOnlyShared")
                : scheme
                  ? `${scheme.type}${scheme.type === "oauth2" ? ` · ${scheme.flow}` : ""}`
                  : undefined
            }
            data={options}
            value={value}
            onChange={(next) => {
              if (!next) return;
              onChange({
                ...(auth ?? {}),
                [schemeID]: authModeDraft(next),
              });
            }}
            error={issueAt(issues ?? {}, `tools.${index}.auth.${schemeID}`)}
            allowDeselect={false}
            disabled={disabled}
            searchable={false}
            style={{ flex: 1, minWidth: 180 }}
          />
        );
      })}
      {names.some((schemeID) => auth?.[schemeID] === "per-user-shared") && (
        <Text size="xs" c="dimmed">
          {t("authMode.sharedFallbackHint")}
        </Text>
      )}
    </Stack>
  );
}

/** The published toolbox versions an agent takes its tools from, plus legacy MCP refs for removal. */
export function ToolFields({
  value,
  onChange,
  toolboxes,
  issues,
  disabled,
}: {
  value: ToolDraft[];
  onChange: (value: ToolDraft[]) => void;
  toolboxes: Toolbox.Summary[];
  issues?: Issues;
  disabled?: boolean;
}) {
  const t = useTranslations("Agents");

  const taken = (source: ToolDraft["source"], ref: string) =>
    value.some((tool) => tool.source === source && tool.ref === ref);

  const patch = (index: number, change: Partial<ToolDraft>) =>
    onChange(
      value.map((tool, at) => (at === index ? { ...tool, ...change } : tool)),
    );

  const toolboxOptions = toolboxes
    .filter(
      (toolbox) =>
        toolbox.publishedVersion !== null && !taken("toolbox", toolbox.id),
    )
    .map((toolbox) => ({
      value: `toolbox:${toolbox.id}`,
      label: `${toolbox.name} ${formatSelector(toolbox.semver ?? toolbox.publishedVersion ?? 0)}`,
    }));

  const pickerData =
    toolboxOptions.length > 0
      ? [{ group: t("toolboxes"), items: toolboxOptions }]
      : [];

  function add(key: string | null) {
    if (!key) return;
    const [source, ref] = key.split(":");
    if (!ref) return;
    if (source !== "toolbox") return;
    const toolbox = toolboxes.find((item) => item.id === ref);
    const version = toolbox?.semver ?? toolbox?.publishedVersion ?? undefined;
    if (version === undefined) return;
    if (taken("toolbox", ref)) return;
    onChange([...value, { source: "toolbox", ref, version, tools: [] }]);
  }

  return (
    <Box id={fieldAnchorId("tools")}>
      <Stack gap="sm">
        <Select
          aria-label={t("addTool")}
          placeholder={t("addTool")}
          data={pickerData}
          value={null}
          onChange={add}
          searchable
          clearable={false}
          disabled={disabled || pickerData.length === 0}
          leftSection={<IconPlus size={16} aria-hidden />}
        />
        <Group gap="md">
          <Anchor component={Link} href="/marketplace" size="sm">
            {t("fromMarketplace")}
          </Anchor>
          <Anchor component={Link} href="/marketplace/custom" size="sm">
            {t("customConnection")}
          </Anchor>
        </Group>
        {value.length === 0 ? (
          <Text size="sm" c="dimmed">
            {t("toolsEmpty")}
          </Text>
        ) : (
          value.map((tool, index) => {
            const toolbox =
              tool.source === "toolbox"
                ? toolboxes.find((item) => item.id === tool.ref)
                : undefined;
            const hiddenToolbox = tool.source === "toolbox" && !toolbox;
            const name =
              tool.source === "toolbox"
                ? hiddenToolbox
                  ? t("privateToolbox")
                  : `${toolbox?.name ?? tool.ref} ${formatSelector(tool.version ?? "")}`
                : tool.ref;
            const coverage =
              tool.tools.length === 0
                ? t("allTools")
                : t("toolCoverage", { count: tool.tools.length });
            const toolIssue = issueAt(issues ?? {}, `tools.${index}`);
            const onlyTools = {
              label: t("onlyTools"),
              placeholder: t("allTools"),
              value: tool.tools,
              onChange: (tools: string[]) => patch(index, { tools }),
              disabled,
            };

            return (
              <Box
                key={`${tool.source}:${tool.ref}:${index}`}
                id={fieldAnchorId(`tools.${index}`)}
              >
                <CollectionCard
                  title={name}
                  meta={
                    <Group gap={6} wrap="nowrap">
                      <Badge
                        variant="light"
                        size="sm"
                        color={tool.source === "mcp" ? "blue" : "teal"}
                      >
                        {t(`toolType.${tool.source}`)}
                      </Badge>
                      <Text size="xs" c="dimmed">
                        {coverage}
                      </Text>
                    </Group>
                  }
                  removeLabel={t("removeTool", { name })}
                  onRemove={() =>
                    onChange(value.filter((_, at) => at !== index))
                  }
                  removeDisabled={disabled}
                >
                  <Stack gap="sm" style={{ flex: 1, minWidth: 0 }}>
                    {hiddenToolbox ? (
                      <Text size="sm" c="dimmed">
                        {t("privateToolboxHint")}
                      </Text>
                    ) : tool.source === "toolbox" ? (
                      <>
                        <ToolboxVersionFields
                          tool={tool}
                          toolbox={toolbox}
                          index={index}
                          disabled={disabled}
                          onPatch={patch}
                        />
                        <ToolboxAuthModes
                          auth={tool.auth}
                          index={index}
                          toolboxID={tool.ref}
                          version={tool.version}
                          issues={issues}
                          disabled={disabled}
                          onChange={(auth) => patch(index, { auth })}
                        />
                      </>
                    ) : (
                      <TagsInput {...onlyTools} />
                    )}
                    {tool.source === "toolbox" && !hiddenToolbox && (
                      <Switch
                        label={t("discoverOnDemand")}
                        description={t("discoverHint")}
                        checked={Boolean(tool.discover)}
                        onChange={(event) =>
                          patch(index, {
                            discover: event.currentTarget.checked
                              ? true
                              : undefined,
                          })
                        }
                        disabled={disabled}
                      />
                    )}
                    {toolIssue && (
                      <Text size="xs" c="red">
                        {toolIssue}
                      </Text>
                    )}
                  </Stack>
                </CollectionCard>
              </Box>
            );
          })
        )}
      </Stack>
    </Box>
  );
}

function ToolboxVersionFields({
  tool,
  toolbox,
  index,
  disabled,
  onPatch,
}: {
  tool: ToolDraft;
  toolbox: Toolbox.Summary | undefined;
  index: number;
  disabled?: boolean;
  onPatch: (index: number, change: Partial<ToolDraft>) => void;
}) {
  const t = useTranslations("Agents");
  const loadVersions = useCallback(
    () => client.toolbox.versions(tool.ref),
    [tool.ref],
  );
  const versionsResource = useResource(
    `toolbox:${tool.ref}:versions`,
    loadVersions,
  );
  const versions = versionsResource.data ?? [];
  const parsed =
    tool.version === undefined
      ? { mode: "exact" as const, base: "" }
      : parseVersionSelector(tool.version, versions);
  const resolution =
    tool.version === undefined
      ? undefined
      : resolveVersionSelector(tool.version, versions);
  const targets = versionTargets(parsed.mode, versions, parsed.base);
  const latest = toolbox?.semver ?? toolbox?.publishedVersion ?? undefined;
  const latestLabel =
    latest === undefined
      ? undefined
      : typeof latest === "number"
        ? `v${latest}`
        : latest;

  const optionLabel = (target: string) => {
    if (parsed.mode !== "exact") return selectorFor(parsed.mode, target);
    const match = versions.find(
      (entry) => entry.status === "published" && entry.semver === target,
    );
    return match
      ? t("versionOption", { value: match.semver, version: match.build })
      : target;
  };

  return (
    <>
      <SimpleGrid cols={{ base: 1, sm: 2 }}>
        <Select
          label={t("versionMode")}
          data={[
            { value: "exact", label: t("versionModes.exact") },
            { value: "tilde", label: t("versionModes.patch") },
            { value: "caret", label: t("versionModes.compatible") },
          ]}
          value={parsed.mode}
          onChange={(value) => {
            if (!value) return;
            const mode = value as VersionMode;
            const base = baseForMode(mode, parsed.base, versions);
            onPatch(index, { version: selectorFor(mode, base) });
          }}
          allowDeselect={false}
          clearable={false}
          disabled={disabled}
          comboboxProps={{ withinPortal: false }}
        />
        <Select
          label={
            parsed.mode === "exact"
              ? t("versionTargetExact")
              : t("versionTargetRange")
          }
          data={[...new Set([parsed.base, ...targets])]
            .filter((target) => target !== "")
            .map((target) => ({ value: target, label: optionLabel(target) }))}
          value={parsed.base || null}
          onChange={(value) => {
            if (value)
              onPatch(index, { version: selectorFor(parsed.mode, value) });
          }}
          allowDeselect={false}
          clearable={false}
          searchable
          disabled={disabled}
          comboboxProps={{ withinPortal: false }}
        />
      </SimpleGrid>
      <Text
        size="xs"
        c={resolution ? "dimmed" : "red"}
        role="status"
        aria-live="polite"
      >
        {versionsResource.data === undefined &&
        versionsResource.error === undefined
          ? t("versionLoading")
          : versionsResource.error !== undefined
            ? t("versionLoadFailed")
            : resolution
              ? t("versionResolvesTo", { value: resolution.semver })
              : t("versionUnresolved")}
      </Text>
      <Group gap="xs" wrap="wrap" align="center">
        {latestLabel !== undefined && tool.version !== latest && (
          <Button
            type="button"
            size="xs"
            variant="light"
            disabled={disabled}
            onClick={() => onPatch(index, { version: latest })}
          >
            {t("useLatestPublished", { version: latestLabel })}
          </Button>
        )}
        <Anchor
          component={Link}
          href={`/toolboxes/${tool.ref}?tab=versions`}
          size="xs"
        >
          {t("viewToolboxVersions", { name: toolbox?.name ?? tool.ref })}
        </Anchor>
        <Text size="xs" c="dimmed">
          {t("toolboxPinNote")}
        </Text>
      </Group>
      <MultiSelect
        label={t("onlyTools")}
        placeholder={t("allTools")}
        value={tool.tools}
        onChange={(tools) => onPatch(index, { tools })}
        disabled={disabled}
        data={[
          ...new Set([...(toolbox?.publishedOperations ?? []), ...tool.tools]),
        ]}
        searchable
        comboboxProps={{ withinPortal: false }}
      />
    </>
  );
}
