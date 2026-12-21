import type { AgentSpec } from "@xone/contracts/agent-spec";
import type { Catalog } from "@xone/contracts/catalog";
import type { Registry } from "@xone/contracts/registry";
import type { Toolbox } from "@xone/contracts/toolbox";

export type PaletteGroup =
  "pages" | "agents" | "toolboxes" | "registry" | "catalog";

export type PaletteEntry = {
  key: string;
  group: PaletteGroup;
  label: string;
  detail: string;
  href: string;
  keywords?: readonly string[];
};

export type PalettePage = {
  href: string;
  label: string;
  detail: string;
};

export type PaletteInput = {
  pages?: readonly PalettePage[];
  agents?: readonly AgentSpec.Detail[];
  toolboxes?: readonly Toolbox.Summary[];
  registry?: readonly Registry.Summary[];
  tools?: readonly Catalog.Tool[];
  /** Localized labels for registry kinds; falls back to the raw kind value. */
  registryKinds?: Partial<Record<Registry.Kind, string>>;
};

export type PaletteSection = {
  group: PaletteGroup;
  items: PaletteEntry[];
};

const GROUP_ORDER: Record<PaletteGroup, number> = {
  pages: 0,
  agents: 1,
  toolboxes: 2,
  registry: 3,
  catalog: 4,
};

const DETAIL_LIMIT = 90;

function clip(value: string, max = DETAIL_LIMIT): string {
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function joinDetail(parts: readonly (string | undefined)[]): string {
  return clip(
    parts
      .map((part) => part?.trim() ?? "")
      .filter(Boolean)
      .join(" · "),
  );
}

/** Only site-relative hrefs are accepted; protocol-relative and scheme URLs are rejected. */
export function isInternalHref(href: string): boolean {
  return (
    href.startsWith("/") &&
    !href.startsWith("//") &&
    !href.includes("\\") &&
    !/[\s\r\n]/.test(href)
  );
}

function catalogSourceKey(source: Catalog.Source): string {
  return source.type === "toolbox"
    ? `toolbox:${source.toolboxID}:${source.toolboxVersion}:${source.sourceID}`
    : `mcp:${source.mcpID}:${source.remoteName}`;
}

function catalogSourceName(source: Catalog.Source): string {
  return source.type === "toolbox" ? source.toolboxName : source.mcpName;
}

function catalogSourceKeywords(source: Catalog.Source): string[] {
  return source.type === "toolbox"
    ? [source.toolboxName, source.sourceID, String(source.toolboxVersion)]
    : [source.mcpName, source.prefix, source.remoteName];
}

/** Builds searchable palette entries from the four list payloads plus role-filtered pages. */
export function buildPaletteItems(input: PaletteInput): PaletteEntry[] {
  const entries: PaletteEntry[] = [
    ...(input.pages ?? []).map((page) => ({
      key: `page:${page.href}`,
      group: "pages" as const,
      label: page.label,
      detail: page.detail,
      href: page.href,
      keywords: [page.label, page.detail],
    })),
    ...(input.agents ?? []).map(({ spec }) => ({
      key: `agent:${spec.id}`,
      group: "agents" as const,
      label: spec.name,
      detail: joinDetail([spec.category, spec.description]),
      href: `/agents/${spec.id}`,
      keywords: [spec.id, spec.category, spec.description, spec.mode],
    })),
    ...(input.toolboxes ?? []).map((toolbox) => ({
      key: `toolbox:${toolbox.id}`,
      group: "toolboxes" as const,
      label: toolbox.name,
      detail: joinDetail([
        toolbox.prefix,
        toolbox.category,
        toolbox.description,
      ]),
      href: `/toolboxes/${toolbox.id}`,
      keywords: [
        toolbox.id,
        toolbox.prefix,
        toolbox.category,
        toolbox.description,
        toolbox.ownerName ?? "",
      ],
    })),
    ...(input.registry ?? []).map((item) => {
      const kind = input.registryKinds?.[item.kind] ?? item.kind;
      return {
        key: `registry:${item.id}`,
        group: "registry" as const,
        label: item.name,
        detail: joinDetail([kind, item.category, item.description]),
        href: `/registry/${item.id}`,
        keywords: [item.id, item.kind, kind, item.category, item.description],
      };
    }),
    ...(input.tools ?? []).map((tool) => ({
      key: `catalog:${catalogSourceKey(tool.source)}:${tool.name}`,
      group: "catalog" as const,
      label: tool.name,
      detail: joinDetail([
        catalogSourceName(tool.source),
        tool.category,
        tool.description,
      ]),
      href: `/catalog/${encodeURIComponent(tool.name)}`,
      keywords: [
        tool.name,
        ...catalogSourceKeywords(tool.source),
        tool.category,
        tool.description,
      ],
    })),
  ];

  const seen = new Set<string>();
  return entries.filter((entry) => {
    if (!isInternalHref(entry.href) || seen.has(entry.key)) return false;
    seen.add(entry.key);
    return true;
  });
}

/** Case- and accent-insensitive (including Vietnamese đ) search normalization. */
export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLocaleLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function startsAtWord(field: string, token: string): boolean {
  return field.split(/[^\p{L}\p{N}]+/u).some((word) => word.startsWith(token));
}

function tokenScore(
  fields: { label: string; detail: string; keywords: string },
  token: string,
): number | undefined {
  if (fields.label === token) return 0;
  if (fields.label.startsWith(token)) return 10;
  if (startsAtWord(fields.label, token)) return 20;
  if (fields.label.includes(token)) return 30;
  if (fields.detail.includes(token)) return 40;
  if (fields.keywords.includes(token)) return 50;
  return undefined;
}

/** Filters entries by every query token and ranks label matches ahead of detail matches. */
export function rankPaletteItems(
  items: readonly PaletteEntry[],
  query: string,
  limit = 50,
): PaletteEntry[] {
  const normalizedQuery = normalizeText(query);
  const bounded = Math.max(0, limit);
  if (normalizedQuery === "") return items.slice(0, bounded);

  const tokens = normalizedQuery.split(" ");
  const matches = items.flatMap((item) => {
    const fields = {
      label: normalizeText(item.label),
      detail: normalizeText(item.detail),
      keywords: normalizeText((item.keywords ?? []).join(" ")),
    };
    const scores = tokens.map((token) => tokenScore(fields, token));
    if (scores.some((score) => score === undefined)) return [];
    const score = scores.reduce<number>(
      (total, value) => total + (value ?? 0),
      0,
    );
    return [{ item, score, label: fields.label }];
  });

  return matches
    .toSorted(
      (left, right) =>
        left.score - right.score ||
        GROUP_ORDER[left.item.group] - GROUP_ORDER[right.item.group] ||
        left.label.localeCompare(right.label) ||
        left.item.key.localeCompare(right.item.key),
    )
    .slice(0, bounded)
    .map(({ item }) => item);
}

/** Groups ranked entries in the order each group first appears, keeping rank order inside. */
export function groupPaletteItems(
  items: readonly PaletteEntry[],
): PaletteSection[] {
  const order: PaletteGroup[] = [];
  const grouped = new Map<PaletteGroup, PaletteEntry[]>();
  for (const item of items) {
    const list = grouped.get(item.group);
    if (list) {
      list.push(item);
      continue;
    }
    grouped.set(item.group, [item]);
    order.push(item.group);
  }
  return order.map((group) => ({ group, items: grouped.get(group) ?? [] }));
}
