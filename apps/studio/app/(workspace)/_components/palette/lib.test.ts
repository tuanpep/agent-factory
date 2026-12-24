import { AgentSpec } from "@xone/contracts/agent-spec";
import { Catalog } from "@xone/contracts/catalog";
import { Registry } from "@xone/contracts/registry";
import { Toolbox } from "@xone/contracts/toolbox";
import { expect, it } from "vitest";

import {
  buildPaletteItems,
  groupPaletteItems,
  isInternalHref,
  normalizeText,
  rankPaletteItems,
  type PaletteEntry,
} from "./lib";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const GUARDRAIL_ID = "grd_01900000-0000-7000-8000-000000000008";
const PROMPT_ID = "prm_01900000-0000-7000-8000-000000000009";
const STAMP = "2026-01-01T00:00:00.000Z";

function agent(
  id: string,
  name: string,
  overrides: Partial<AgentSpec.Info> = {},
): AgentSpec.Detail {
  return {
    spec: AgentSpec.Info.parse({
      id,
      name,
      description: "Plans trips.",
      category: "travel",
      ...overrides,
    }),
    revision: 1,
    errors: [],
  };
}

function toolbox(
  id: string,
  name: string,
  overrides: Partial<Toolbox.Summary> = {},
): Toolbox.Summary {
  return Toolbox.Summary.parse({
    id,
    name,
    description: "Charges cards.",
    category: "finance",
    prefix: "pay",
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: null,
    ownerName: null,
    reviewState: null,
    updatedAt: STAMP,
    ...overrides,
  });
}

function registryItem(
  id: string,
  name: string,
  kind: Registry.Kind,
  description = "",
): Registry.Summary {
  return Registry.Summary.parse({
    id,
    kind,
    name,
    category: "common",
    description,
    updatedAt: STAMP,
  });
}

function catalogTool(
  name: string,
  description = "Charge a card.",
  parameters: Record<string, unknown> = { type: "object" },
): Catalog.Tool {
  return Catalog.Tool.parse({
    name,
    description,
    parameters,
    strict: false,
    source: {
      type: "toolbox",
      toolboxID: TOOLBOX_ID,
      toolboxVersion: 2,
      toolboxName: "payments",
      sourceID: "pay",
    },
    version: 2,
    risk: "write",
    category: "finance",
    pin: {
      toolboxID: TOOLBOX_ID,
      toolboxVersion: 2,
      sourceID: "pay",
      toolName: name,
      definitionHash: "hash",
    },
    review: {
      state: "approved",
      baselineHash: null,
      currentHash: "hash",
      reviewedAt: null,
    },
    permission: { default: "ask", patterns: [] },
  });
}

function entry(
  overrides: Partial<PaletteEntry> & Pick<PaletteEntry, "key" | "label">,
): PaletteEntry {
  return {
    group: "agents",
    detail: "",
    href: `/agents/${overrides.key}`,
    ...overrides,
  };
}

it("builds entries from all four list payloads with useful labels and hrefs", () => {
  const items = buildPaletteItems({
    pages: [
      { href: "/agents", label: "Agents", detail: "Build" },
      { href: "https://example.test/escape", label: "Unsafe", detail: "" },
      { href: "//example.test/escape", label: "Protocol", detail: "" },
    ],
    agents: [agent(AGENT_ID, "trip-planner")],
    toolboxes: [toolbox(TOOLBOX_ID, "payments")],
    registry: [
      registryItem(GUARDRAIL_ID, "pii-filter", "guardrail", "Redacts emails"),
    ],
    tools: [catalogTool("pay_charge")],
    registryKinds: { guardrail: "Guardrail" },
  });

  expect(items.map((item) => item.group)).toEqual([
    "pages",
    "agents",
    "toolboxes",
    "registry",
    "catalog",
  ]);
  const byGroup = new Map(items.map((item) => [item.group, item]));
  expect(byGroup.get("agents")).toMatchObject({
    key: `agent:${AGENT_ID}`,
    label: "trip-planner",
    href: `/agents/${AGENT_ID}`,
  });
  expect(byGroup.get("agents")?.detail).toContain("travel");
  expect(byGroup.get("agents")?.detail).toContain("Plans trips.");
  expect(byGroup.get("toolboxes")).toMatchObject({
    key: `toolbox:${TOOLBOX_ID}`,
    label: "payments",
    href: `/toolboxes/${TOOLBOX_ID}`,
  });
  expect(byGroup.get("toolboxes")?.detail).toContain("pay");
  expect(byGroup.get("toolboxes")?.detail).toContain("finance");
  expect(byGroup.get("registry")).toMatchObject({
    key: `registry:${GUARDRAIL_ID}`,
    label: "pii-filter",
    href: `/registry/${GUARDRAIL_ID}`,
  });
  expect(byGroup.get("registry")?.detail).toContain("Guardrail");
  expect(byGroup.get("catalog")).toMatchObject({
    key: `catalog:${TOOLBOX_ID}:2:pay:pay_charge`,
    label: "pay_charge",
    href: "/catalog/pay_charge",
  });
  expect(byGroup.get("catalog")?.detail).toContain("payments");
  expect(items.some((item) => item.label === "Unsafe")).toBe(false);
  expect(items.some((item) => item.label === "Protocol")).toBe(false);
});

it("deduplicates repeated keys and omits arguments from catalog keywords", () => {
  const items = buildPaletteItems({
    agents: [agent(AGENT_ID, "trip-planner"), agent(AGENT_ID, "duplicate")],
    tools: [
      catalogTool("pay_charge", "Charge a card.", {
        type: "object",
        properties: { internalArgumentName: { type: "string" } },
      }),
    ],
  });

  expect(items.filter((item) => item.group === "agents")).toHaveLength(1);
  expect(items.find((item) => item.group === "agents")?.label).toBe(
    "trip-planner",
  );
  const catalog = items.find((item) => item.group === "catalog");
  expect(
    `${catalog?.label} ${catalog?.detail} ${catalog?.keywords?.join(" ")}`,
  ).not.toContain("internalArgumentName");
});

it("recognizes only safe internal hrefs", () => {
  for (const href of [
    "/",
    "/agents/agt_1",
    "/toolboxes/tbx_1?tab=versions",
    "/catalog/pay_charge",
  ]) {
    expect(isInternalHref(href)).toBe(true);
  }
  for (const href of [
    "agents",
    "//example.test",
    "https://example.test/agents",
    "javascript:alert(1)",
    "/agents with space",
    "/agents\\evil",
  ]) {
    expect(isInternalHref(href)).toBe(false);
  }
});

it("normalizes case, accents and Vietnamese đ", () => {
  expect(normalizeText("  Trợ lý Đặc biệt  ")).toBe("tro ly dac biet");
  expect(
    rankPaletteItems(
      [entry({ key: "agent:1", label: "Trợ lý du lịch" })],
      "tro ly",
    ),
  ).toHaveLength(1);
});

it("ranks exact, prefix, word, substring, detail and keyword matches in order", () => {
  const entries = [
    entry({ key: "keyword", label: "Other", keywords: ["orders"] }),
    entry({ key: "detail", label: "Other", detail: "Handles orders" }),
    entry({ key: "substring", label: "Borders" }),
    entry({ key: "word", label: "Travel orders" }),
    entry({ key: "prefix", label: "Orders team" }),
    entry({ key: "exact", label: "orders" }),
  ];

  expect(rankPaletteItems(entries, "ORD").map((item) => item.key)).toEqual([
    "exact",
    "prefix",
    "word",
    "substring",
    "detail",
    "keyword",
  ]);
  expect(rankPaletteItems(entries, "orders").map((item) => item.key)).toEqual([
    "exact",
    "prefix",
    "word",
    "substring",
    "detail",
    "keyword",
  ]);
});

it("requires every query token and matches tokens across fields", () => {
  const entries = [
    entry({
      key: "match",
      label: "payments",
      detail: "Charge a card",
    }),
    entry({ key: "partial", label: "payments" }),
  ];

  expect(rankPaletteItems(entries, "pay card").map((item) => item.key)).toEqual(
    ["match"],
  );
  expect(rankPaletteItems(entries, "   ").map((item) => item.key)).toEqual([
    "match",
    "partial",
  ]);
});

it("breaks ties by group and label and respects the limit", () => {
  const entries = [
    entry({
      key: "toolbox",
      group: "toolboxes",
      label: "Alpha box",
      href: "/toolboxes/1",
    }),
    entry({
      key: "agent:2",
      label: "Alpha two",
      href: "/agents/2",
    }),
    entry({
      key: "agent:1",
      label: "Alpha one",
      href: "/agents/1",
    }),
  ];

  expect(rankPaletteItems(entries, "alpha").map((item) => item.key)).toEqual([
    "agent:1",
    "agent:2",
    "toolbox",
  ]);
  expect(rankPaletteItems(entries, "alpha", 2).map((item) => item.key)).toEqual(
    ["agent:1", "agent:2"],
  );
  expect(rankPaletteItems(entries, "alpha", 0)).toEqual([]);
});

it("groups sections in first-ranked order while keeping rank order inside", () => {
  const entries = [
    entry({
      key: "toolbox:1",
      group: "toolboxes",
      label: "payments",
      href: "/toolboxes/1",
    }),
    entry({
      key: "agent:1",
      label: "payments helper",
      href: "/agents/1",
    }),
    entry({
      key: "toolbox:2",
      group: "toolboxes",
      label: "payments backup",
      href: "/toolboxes/2",
    }),
  ];

  const sections = groupPaletteItems(entries);
  expect(sections.map((section) => section.group)).toEqual([
    "toolboxes",
    "agents",
  ]);
  expect(sections[0]?.items.map((item) => item.key)).toEqual([
    "toolbox:1",
    "toolbox:2",
  ]);
  expect(sections[1]?.items.map((item) => item.key)).toEqual(["agent:1"]);
});

it("keeps registry raw kind searchable even when a localized label is shown", () => {
  const items = buildPaletteItems({
    registry: [registryItem(PROMPT_ID, "tone-guide", "prompt")],
    registryKinds: { prompt: "Prompt block" },
  });

  expect(items[0]?.detail).toContain("Prompt block");
  expect(rankPaletteItems(items, "prompt")).toHaveLength(1);
});
