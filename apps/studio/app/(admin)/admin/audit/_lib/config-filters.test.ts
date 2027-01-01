// @vitest-environment node

import { Audit } from "@xone/contracts/audit";
import { describe, expect, it } from "vitest";

import {
  CONFIG_FILTER_KEYS,
  CONFIG_TYPES,
  configExportFilename,
  configFilterQueryString,
  configFiltersFromParams,
  configQueryString,
  configRowKey,
  configTypeKey,
  emptyConfigFilters,
  validateConfigFilters,
} from "./config-filters";
import en from "@/messages/en.json";
import vi from "@/messages/vi.json";

const ACTOR_ID = "usr_01900000-0000-7000-8000-000000000002";
const TARGET = "agt_01900000-0000-7000-8000-000000000003";
const FROM = "2026-01-01T00:00:00.000Z";
const TO = "2026-01-02T00:00:00.000Z";

describe("configuration audit filter validation", () => {
  it("lists every contract event type", () => {
    expect(CONFIG_TYPES).toEqual(Audit.ConfigType.options);
    expect(CONFIG_TYPES).toContain("config.agent.created");
    expect(CONFIG_TYPES).toContain("config.secret.removed");
  });

  it("validates and normalizes all filters through Audit.ConfigQuery", () => {
    const result = validateConfigFilters({
      actor: `  ${ACTOR_ID} `,
      target: ` ${TARGET} `,
      type: "config.agent.created",
      from: FROM,
      to: TO,
      limit: "0010",
    });

    expect(result.issues).toEqual({});
    expect(result.filters).toEqual({
      actor: ACTOR_ID,
      target: TARGET,
      type: "config.agent.created",
      from: FROM,
      to: TO,
      limit: "10",
    });
    expect(result.query).toEqual(
      Audit.ConfigQuery.parse({
        actor: ACTOR_ID,
        target: TARGET,
        type: "config.agent.created",
        from: FROM,
        to: TO,
        limit: 10,
      }),
    );
  });

  it("reports invalid fields and keeps the valid ones", () => {
    const result = validateConfigFilters({
      type: "unknown.event",
      actor: ACTOR_ID,
      limit: "0",
    });

    expect(Object.keys(result.issues).sort()).toEqual(["limit", "type"]);
    expect(result.issues.type).toBeTruthy();
    expect(result.issues.limit).toBeTruthy();
    expect(result.query).toEqual({ actor: ACTOR_ID });
    expect(result.filters).toEqual({
      ...emptyConfigFilters(),
      actor: ACTOR_ID,
    });
  });

  it("rejects a limit above 10000 and treats blank fields as unset", () => {
    const tooLarge = validateConfigFilters({ limit: "10001" });
    expect(Object.keys(tooLarge.issues)).toEqual(["limit"]);
    expect(tooLarge.query).toEqual({});

    const blank = validateConfigFilters({
      actor: "   ",
      target: " ",
      type: "",
      limit: "",
    });
    expect(blank.issues).toEqual({});
    expect(blank.query).toEqual({});
    expect(blank.filters).toEqual(emptyConfigFilters());
  });

  it("reads only known URL keys and drops invalid or unknown values", () => {
    const params = new URLSearchParams({
      actor: ACTOR_ID,
      target: TARGET,
      type: "bad",
      from: FROM,
      limit: "5",
      unknown: "ignored",
    });

    const result = configFiltersFromParams(params);

    expect(result.filters).toEqual({
      ...emptyConfigFilters(),
      actor: ACTOR_ID,
      target: TARGET,
      from: FROM,
      limit: "5",
    });
    expect(result.query).toEqual({
      actor: ACTOR_ID,
      target: TARGET,
      from: FROM,
      limit: 5,
    });
    expect(Object.keys(result.issues)).toEqual(["type"]);
  });

  it("serializes filters in canonical order without unknown or invalid values", () => {
    expect(CONFIG_FILTER_KEYS).toEqual([
      "actor",
      "target",
      "type",
      "from",
      "to",
      "limit",
    ]);

    const params = new URLSearchParams();
    params.set("actor", ACTOR_ID);
    params.set("target", TARGET);
    params.set("type", "config.agent.created");
    params.set("limit", "25");
    expect(
      configFilterQueryString({
        actor: ACTOR_ID,
        target: TARGET,
        type: "config.agent.created",
        from: "",
        to: "",
        limit: "25",
      }),
    ).toBe(params.toString());

    expect(configQueryString({ limit: 10 })).toBe("limit=10");
    expect(configFilterQueryString(emptyConfigFilters())).toBe("");
  });
});

describe("configuration audit export helpers", () => {
  it("builds a clean timestamped JSON file name", () => {
    expect(configExportFilename("2026-01-01T00:00:00.000Z")).toBe(
      "config-audit-2026-01-01T00-00-00-000Z.json",
    );
    expect(configExportFilename("///:::")).toBe("config-audit-export.json");
    expect(configExportFilename("  a.b/c  ")).toBe("config-audit-a-b-c.json");
  });

  it("builds a stable row key and short type key from the record", () => {
    const record = Audit.ConfigRecord.parse({
      seq: 3,
      time: FROM,
      type: "config.agent.created",
      actor: ACTOR_ID,
      target: TARGET,
      version: 1,
      hash: "a".repeat(64),
    });
    expect(configRowKey(record)).toBe(`3:${FROM}:config.agent.created`);
    expect(configTypeKey(record.type)).toBe("agent.created");
  });
});

/** A dotted event type is a path into the nested catalog. */
const label = (types: unknown, type: string) =>
  type
    .split(".")
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      types,
    );

it.each(["en", "vi"] as const)(
  "names every audit event type in %s",
  (locale) => {
    const audit = { en, vi }[locale].Audit;
    expect([
      ...CONFIG_TYPES.filter(
        (type) =>
          typeof label(audit.config.types, configTypeKey(type)) !== "string",
      ),
      ...Audit.AuthType.options.filter(
        (type) => typeof label(audit.auth.types, type) !== "string",
      ),
    ]).toEqual([]);
  },
);
