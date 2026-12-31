// @vitest-environment node

import { Audit } from "@xone/contracts/audit";
import { describe, expect, it } from "vitest";

import {
  callRowKey,
  emptyFilters,
  exportFilename,
  FILTER_KEYS,
  filterQueryString,
  filtersFromParams,
  formatDefinitionHash,
  formatDuration,
  formatTargets,
  formatToolboxCall,
  queryString,
  validateFilters,
} from "./filters";

const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000005";
const FROM = "2026-01-01T00:00:00.000Z";
const TO = "2026-01-02T00:00:00.000Z";

describe("audit filter validation", () => {
  it("validates and normalizes all filters through Audit.Query", () => {
    const result = validateFilters({
      from: `  ${FROM} `,
      to: TO,
      toolboxID: TOOLBOX_ID,
      runID: "run_1",
      origin: "cron",
      limit: "0010",
    });

    expect(result.issues).toEqual({});
    expect(result.filters).toEqual({
      from: FROM,
      to: TO,
      toolboxID: TOOLBOX_ID,
      runID: "run_1",
      origin: "cron",
      limit: "10",
    });
    expect(result.query).toEqual(
      Audit.Query.parse({
        from: FROM,
        to: TO,
        toolboxID: TOOLBOX_ID,
        runID: "run_1",
        origin: "cron",
        limit: 10,
      }),
    );
  });

  it("reports an unknown origin and keeps valid filters", () => {
    const result = validateFilters({ origin: "other", runID: "run_1" });
    expect(Object.keys(result.issues)).toEqual(["origin"]);
    expect(result.query).toEqual({ runID: "run_1" });
  });

  it("reports invalid fields and keeps the valid ones", () => {
    const result = validateFilters({
      toolboxID: "not-a-toolbox",
      runID: "run_1",
      limit: "0",
    });

    expect(Object.keys(result.issues).sort()).toEqual(["limit", "toolboxID"]);
    expect(result.issues.limit).toBeTruthy();
    expect(result.issues.toolboxID).toContain("tbx_");
    expect(result.query).toEqual({ runID: "run_1" });
    expect(result.filters).toEqual({
      ...emptyFilters(),
      runID: "run_1",
    });
  });

  it("rejects a limit above 10000 and treats blank fields as unset", () => {
    const tooLarge = validateFilters({ limit: "10001" });
    expect(Object.keys(tooLarge.issues)).toEqual(["limit"]);
    expect(tooLarge.query).toEqual({});

    const blank = validateFilters({ from: "   ", runID: "", limit: " " });
    expect(blank.issues).toEqual({});
    expect(blank.query).toEqual({});
    expect(blank.filters).toEqual(emptyFilters());
  });

  it("reads only known URL keys and drops invalid or unknown values", () => {
    const params = new URLSearchParams({
      from: FROM,
      toolboxID: "bad",
      runID: "run_1",
      limit: "5",
      unknown: "ignored",
    });

    const result = filtersFromParams(params);

    expect(result.filters).toEqual({
      ...emptyFilters(),
      from: FROM,
      runID: "run_1",
      limit: "5",
    });
    expect(result.query).toEqual({ from: FROM, runID: "run_1", limit: 5 });
    expect(Object.keys(result.issues)).toEqual(["toolboxID"]);
  });

  it("serializes filters in canonical order without unknown or invalid values", () => {
    expect(FILTER_KEYS).toEqual([
      "from",
      "to",
      "toolboxID",
      "runID",
      "origin",
      "limit",
    ]);

    const params = new URLSearchParams();
    params.set("from", FROM);
    params.set("runID", "run_1");
    params.set("limit", "25");
    expect(
      filterQueryString({
        from: FROM,
        to: "",
        toolboxID: "bad",
        runID: "run_1",
        origin: "",
        limit: "25",
      }),
    ).toBe(params.toString());

    expect(queryString({ limit: 10 })).toBe("limit=10");
    expect(filterQueryString(emptyFilters())).toBe("");
  });
});

describe("audit export helpers", () => {
  it("builds a clean timestamped JSON file name", () => {
    expect(exportFilename("2026-01-01T00:00:00.000Z")).toBe(
      "toolbox-audit-2026-01-01T00-00-00-000Z.json",
    );
    expect(exportFilename("///:::")).toBe("toolbox-audit-export.json");
    expect(exportFilename("  a.b/c  ")).toBe("toolbox-audit-a-b-c.json");
  });

  it("formats redacted call cells", () => {
    expect(formatToolboxCall({})).toBe("—");
    expect(formatToolboxCall({ toolboxID: TOOLBOX_ID })).toBe(TOOLBOX_ID);
    expect(
      formatToolboxCall({ toolboxID: TOOLBOX_ID, toolboxVersion: 2 }),
    ).toBe(`${TOOLBOX_ID} v2`);
    expect(formatDefinitionHash({})).toBe("—");
    expect(formatDefinitionHash({ definitionHash: "abc123" })).toBe("abc123");
    expect(formatTargets([])).toBe("—");
    expect(formatTargets(["api.example.com", "***"])).toBe(
      "api.example.com, ***",
    );
    expect(formatDuration(12)).toBe("12 ms");
    expect(callRowKey({ runID: "run_1", seq: 3, callID: "call_1" })).toBe(
      "run_1:3:call_1",
    );
  });

  it("builds a row key from the schema fields", () => {
    const call = Audit.Call.parse({
      runID: "run_1",
      seq: 1,
      time: FROM,
      callID: "call_1",
      tool: "orders_get",
      targets: [],
      approval: "none",
      outcome: "ok",
      durationMs: 3,
    });
    expect(callRowKey(call)).toBe("run_1:1:call_1");
  });
});
