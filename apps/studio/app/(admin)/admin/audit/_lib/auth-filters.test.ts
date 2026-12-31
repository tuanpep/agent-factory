// @vitest-environment node

import { Audit } from "@xone/contracts/audit";
import { describe, expect, it } from "vitest";

import {
  AUTH_FILTER_KEYS,
  AUTH_TYPES,
  authExportFilename,
  authFilterQueryString,
  authFiltersFromParams,
  authQueryString,
  authRowKey,
  emptyAuthFilters,
  validateAuthFilters,
} from "./auth-filters";

const USER_ID = "usr_01900000-0000-7000-8000-000000000002";
const FROM = "2026-01-01T00:00:00.000Z";
const TO = "2026-01-02T00:00:00.000Z";

describe("auth audit filter validation", () => {
  it("lists every contract event type", () => {
    expect(AUTH_TYPES).toEqual(Audit.AuthType.options);
    expect(AUTH_TYPES).toContain("auth.signed_in");
    expect(AUTH_TYPES).toContain("token.revoked");
  });

  it("validates and normalizes all filters through Audit.AuthQuery", () => {
    const result = validateAuthFilters({
      user: `  ${USER_ID} `,
      type: "token.created",
      from: FROM,
      to: TO,
      limit: "0010",
    });

    expect(result.issues).toEqual({});
    expect(result.filters).toEqual({
      user: USER_ID,
      type: "token.created",
      from: FROM,
      to: TO,
      limit: "10",
    });
    expect(result.query).toEqual(
      Audit.AuthQuery.parse({
        user: USER_ID,
        type: "token.created",
        from: FROM,
        to: TO,
        limit: 10,
      }),
    );
  });

  it("reports invalid fields and keeps the valid ones", () => {
    const result = validateAuthFilters({
      type: "unknown.event",
      user: USER_ID,
      limit: "0",
    });

    expect(Object.keys(result.issues).sort()).toEqual(["limit", "type"]);
    expect(result.issues.type).toBeTruthy();
    expect(result.issues.limit).toBeTruthy();
    expect(result.query).toEqual({ user: USER_ID });
    expect(result.filters).toEqual({
      ...emptyAuthFilters(),
      user: USER_ID,
    });
  });

  it("rejects a limit above 10000 and treats blank fields as unset", () => {
    const tooLarge = validateAuthFilters({ limit: "10001" });
    expect(Object.keys(tooLarge.issues)).toEqual(["limit"]);
    expect(tooLarge.query).toEqual({});

    const blank = validateAuthFilters({
      user: "   ",
      type: "",
      from: " ",
      limit: "",
    });
    expect(blank.issues).toEqual({});
    expect(blank.query).toEqual({});
    expect(blank.filters).toEqual(emptyAuthFilters());
  });

  it("reads only known URL keys and drops invalid or unknown values", () => {
    const params = new URLSearchParams({
      user: USER_ID,
      type: "bad",
      from: FROM,
      limit: "5",
      unknown: "ignored",
    });

    const result = authFiltersFromParams(params);

    expect(result.filters).toEqual({
      ...emptyAuthFilters(),
      user: USER_ID,
      from: FROM,
      limit: "5",
    });
    expect(result.query).toEqual({ user: USER_ID, from: FROM, limit: 5 });
    expect(Object.keys(result.issues)).toEqual(["type"]);
  });

  it("serializes filters in canonical order without unknown or invalid values", () => {
    expect(AUTH_FILTER_KEYS).toEqual(["user", "type", "from", "to", "limit"]);

    const params = new URLSearchParams();
    params.set("user", USER_ID);
    params.set("type", "auth.signed_in");
    params.set("limit", "25");
    expect(
      authFilterQueryString({
        user: USER_ID,
        type: "auth.signed_in",
        from: "",
        to: "",
        limit: "25",
      }),
    ).toBe(params.toString());

    expect(authQueryString({ limit: 10 })).toBe("limit=10");
    expect(authFilterQueryString(emptyAuthFilters())).toBe("");
  });
});

describe("auth audit export helpers", () => {
  it("builds a clean timestamped JSON file name", () => {
    expect(authExportFilename("2026-01-01T00:00:00.000Z")).toBe(
      "auth-audit-2026-01-01T00-00-00-000Z.json",
    );
    expect(authExportFilename("///:::")).toBe("auth-audit-export.json");
    expect(authExportFilename("  a.b/c  ")).toBe("auth-audit-a-b-c.json");
  });

  it("builds a stable row key from the record", () => {
    const record = Audit.AuthRecord.parse({
      seq: 3,
      time: FROM,
      type: "auth.signed_in",
      actor: USER_ID,
      subject: null,
      ip: null,
      userAgent: null,
      outcome: "ok",
      reason: null,
    });
    expect(authRowKey(record)).toBe(`3:${FROM}:auth.signed_in`);
  });
});
