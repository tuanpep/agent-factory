"use client";

import {
  Alert,
  Box,
  Button,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
  TextInput,
} from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import type { Agent } from "@xone/contracts/agent";
import type { AgentSpec } from "@xone/contracts/agent-spec";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useState, type KeyboardEvent } from "react";

import { useAuth } from "@/app/_components/auth/auth-context";
import { areaTabs, type AreaKey } from "@/app/_lib/areas";
import { client } from "@/app/_lib/client";
import { memberAgents } from "@/app/_lib/member-agents";
import { isAdmin } from "@/app/_lib/roles";
import { useResource } from "@/app/_lib/use-request";
import { memberships } from "@/app/_lib/workspace-scope";
import { adminNavigation } from "@/app/(admin)/_components/admin-nav";
import { mayUseAdmin } from "@/app/_lib/admin-access";
import { navigationGroups } from "../shell-nav";
import {
  buildPaletteItems,
  groupPaletteItems,
  rankPaletteItems,
  type PaletteEntry,
} from "./lib";

const loadDefinitions = () => client.agent.specs();
const loadRunnableAgents = () => client.agent.list();
const loadToolboxes = () => client.toolbox.list();
const loadRegistry = () => client.registry.list();
const loadCatalog = () => client.catalog.tools();

function PaletteContent({
  onClose,
  surface,
}: {
  onClose: () => void;
  surface: "studio" | "admin";
}) {
  const t = useTranslations("Palette");
  const tShell = useTranslations("Shell");
  const tKind = useTranslations("Registry.kindSingular");
  const { user } = useAuth();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const listboxId = useId();

  // Definitions are admin-only, so contributors search the agents they can run.
  const admin = isAdmin(user);
  const member = memberships(user).length > 0;
  const agents = useResource<(AgentSpec.Detail | Agent.Summary)[]>(
    admin ? "agent.specs" : member ? "agent.member-list" : "agent.list",
    admin ? loadDefinitions : member ? memberAgents : loadRunnableAgents,
  );
  const toolboxes = useResource("toolbox.list", loadToolboxes);
  const registry = useResource("registry.list", loadRegistry);
  const tools = useResource("catalog.tools", loadCatalog);

  const tabPages = (area: AreaKey, detail: string) =>
    areaTabs(area, user.role).map((tab) => ({
      href: tab.href,
      label: tShell(`tabs.${tab.label}`),
      detail,
    }));
  // A destination with tabs is listed tab by tab, so each page is found by its own name.
  const groups =
    surface === "admin" ? adminNavigation(user) : navigationGroups(user);
  const pages = [
    ...groups.flatMap((group) =>
      group.items.flatMap((item) =>
        item.area
          ? tabPages(item.area, tShell(`nav.${item.label}`))
          : [
              {
                href: item.href,
                label: tShell(`nav.${item.label}`),
                detail: tShell(`groups.${group.labelKey}`),
              },
            ],
      ),
    ),
    ...(surface === "studio" && mayUseAdmin(user)
      ? [
          {
            href: "/admin",
            label: tShell("openAdmin"),
            detail: tShell("openAdmin"),
          },
        ]
      : []),
    ...(surface === "admin"
      ? [
          {
            href: "/",
            label: tShell("openStudio"),
            detail: tShell("openStudio"),
          },
        ]
      : []),
    ...(surface === "studio"
      ? tabPages("account", tShell("accountSettings"))
      : []),
  ];
  const items = buildPaletteItems({
    pages,
    agents: (agents.data ?? []).map((agent) =>
      "spec" in agent ? agent.spec : agent,
    ),
    toolboxes: toolboxes.data ?? [],
    registry: registry.data ?? [],
    tools: tools.data ?? [],
    registryKinds: {
      policy: tKind("policy"),
      skill: tKind("skill"),
      prompt: tKind("prompt"),
      guardrail: tKind("guardrail"),
    },
  });
  const ranked = rankPaletteItems(items, query);
  const sections = groupPaletteItems(ranked);
  const ordered = sections.flatMap((section) => section.items);
  const indexByKey = new Map(
    ordered.map((item, index) => [item.key, index] as const),
  );
  const safeIndex =
    ordered.length === 0
      ? -1
      : Math.min(Math.max(activeIndex, 0), ordered.length - 1);
  const optionId = (index: number) => `${listboxId}-option-${index}`;
  const activeDescendant = safeIndex >= 0 ? optionId(safeIndex) : undefined;

  const resources = [
    { label: t("sources.agents"), resource: agents },
    { label: t("sources.toolboxes"), resource: toolboxes },
    { label: t("sources.registry"), resource: registry },
    { label: t("sources.catalog"), resource: tools },
  ];
  const failed = resources.filter(
    ({ resource }) => resource.error !== undefined,
  );
  const anyLoading = resources.some(
    ({ resource }) =>
      resource.data === undefined && resource.error === undefined,
  );
  const loadedAny = resources.some(
    ({ resource }) => resource.data !== undefined,
  );
  const allEmpty = resources.every(
    ({ resource }) => resource.data !== undefined && resource.data.length === 0,
  );
  const queryText = query.trim();
  const announcement = anyLoading
    ? t("loading")
    : t("resultCount", { count: ordered.length });

  function choose(item: PaletteEntry) {
    onClose();
    router.push(item.href);
  }

  function handleInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (ordered.length === 0) return;
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      const current = safeIndex < 0 ? 0 : safeIndex;
      setActiveIndex((current + step + ordered.length) % ordered.length);
      return;
    }
    if (event.key === "Enter") {
      const item = safeIndex >= 0 ? ordered[safeIndex] : undefined;
      if (!item) return;
      event.preventDefault();
      choose(item);
    }
  }

  const emptyContent =
    ordered.length === 0 ? (
      anyLoading ? (
        <Group gap="xs" justify="center" py="sm">
          <Loader size="xs" aria-hidden />
          <Text size="sm" c="dimmed">
            {t("loading")}
          </Text>
        </Group>
      ) : failed.length > 0 && !loadedAny ? null : queryText !== "" ? (
        <Stack gap={2} py="sm" align="center">
          <Text size="sm" fw={500}>
            {t("noMatches", { name: queryText })}
          </Text>
          <Text size="xs" c="dimmed">
            {t("noMatchesHint")}
          </Text>
        </Stack>
      ) : (
        <Stack gap={2} py="sm" align="center">
          <Text size="sm" fw={500}>
            {t("emptyTitle")}
          </Text>
          <Text size="xs" c="dimmed">
            {t("emptyDescription")}
          </Text>
        </Stack>
      )
    ) : null;

  return (
    <Stack gap="sm">
      <TextInput
        data-autofocus
        role="combobox"
        aria-label={t("inputLabel")}
        aria-expanded={true}
        aria-controls={listboxId}
        aria-activedescendant={activeDescendant}
        aria-autocomplete="list"
        placeholder={t("placeholder")}
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setActiveIndex(0);
        }}
        onKeyDown={handleInputKeyDown}
        leftSection={<IconSearch size={16} aria-hidden />}
        autoComplete="off"
        spellCheck={false}
      />
      {failed.length > 0 && (
        <Alert color="red" role="alert" title={t("loadFailedTitle")}>
          <Stack gap="xs">
            <Text size="sm">
              {t("loadFailed", {
                names: failed.map(({ label }) => label).join(", "),
              })}
            </Text>
            <Button
              type="button"
              variant="default"
              size="xs"
              w="fit-content"
              onClick={() =>
                failed.forEach(({ resource }) => resource.reload())
              }
            >
              {t("retry")}
            </Button>
          </Stack>
        </Alert>
      )}
      <Box
        id={listboxId}
        role="listbox"
        aria-label={t("results")}
        style={{ maxHeight: 360, overflowY: "auto" }}
      >
        {sections.map((section) => (
          <Box
            key={section.group}
            role="group"
            aria-label={t(`groups.${section.group}`)}
          >
            <Text
              component="div"
              role="presentation"
              size="xs"
              fw={600}
              c="dimmed"
              tt="uppercase"
              px="xs"
              pt="xs"
              pb={4}
            >
              {t(`groups.${section.group}`)}
            </Text>
            {section.items.map((item) => {
              const index = indexByKey.get(item.key) ?? 0;
              const selected = index === safeIndex;
              return (
                <Box
                  key={item.key}
                  id={optionId(index)}
                  role="option"
                  aria-selected={selected}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(item)}
                  px="sm"
                  py="xs"
                  style={{
                    cursor: "pointer",
                    borderRadius: "var(--mantine-radius-sm)",
                    background: selected
                      ? "var(--mantine-color-default-hover)"
                      : undefined,
                  }}
                >
                  <Text size="sm" fw={selected ? 600 : 500} truncate>
                    {item.label}
                  </Text>
                  {item.detail !== "" && (
                    <Text size="xs" c="dimmed" truncate>
                      {item.detail}
                    </Text>
                  )}
                </Box>
              );
            })}
          </Box>
        ))}
      </Box>
      {emptyContent}
      {ordered.length > 0 && allEmpty && queryText === "" && (
        <Stack gap={0} align="center">
          <Text size="xs" fw={500}>
            {t("emptyTitle")}
          </Text>
          <Text size="xs" c="dimmed">
            {t("emptyDescription")}
          </Text>
        </Stack>
      )}
      <Group justify="space-between" gap="sm" wrap="wrap">
        <Text size="xs" c="dimmed" role="status" aria-live="polite">
          {announcement}
        </Text>
        <Text size="xs" c="dimmed">
          {t("footer.hint")}
        </Text>
      </Group>
    </Stack>
  );
}

/** Accessible quick switch over pages, agents, toolboxes, registry items and catalog tools. */
export function CommandPalette({
  opened,
  onClose,
  surface = "studio",
}: {
  opened: boolean;
  onClose: () => void;
  surface?: "studio" | "admin";
}) {
  const t = useTranslations("Palette");
  return (
    <Modal
      opened={opened}
      onClose={onClose}
      title={t("title")}
      size="lg"
      centered
      closeButtonProps={{ "aria-label": t("close") }}
    >
      {opened && <PaletteContent onClose={onClose} surface={surface} />}
    </Modal>
  );
}
