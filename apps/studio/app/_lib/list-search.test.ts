import { describe, expect, it } from "vitest";

import {
  readChoice,
  readEnum,
  readPage,
  readParam,
  readSort,
  toSearch,
  withQuery,
  writePage,
  writeParam,
  writeSort,
} from "./list-search";

describe("readParam and writeParam", () => {
  it("reads missing and empty params as undefined", () => {
    const params = new URLSearchParams("state=pending&q=");
    expect(readParam(params, "state")).toBe("pending");
    expect(readParam(params, "q")).toBeUndefined();
    expect(readParam(params, "missing")).toBeUndefined();
  });

  it("writes and clears params without dropping siblings", () => {
    const params = new URLSearchParams("kind=policy&category=ops");
    expect(writeParam(params, "category", "gov")).toBe(
      "kind=policy&category=gov",
    );
    expect(writeParam(params, "category", null)).toBe("kind=policy");
    expect(writeParam(params, "category", "")).toBe("kind=policy");
  });

  it("joins a pathname with an optional query", () => {
    expect(withQuery("/registry", "")).toBe("/registry");
    expect(withQuery("/registry", "kind=skill")).toBe("/registry?kind=skill");
  });
});

describe("URL-backed filter helpers", () => {
  const states = ["pending", "approved", "rejected"] as const;

  it("accepts allowed values and ignores unknown or empty ones", () => {
    expect(
      readChoice(new URLSearchParams("state=approved"), "state", states),
    ).toBe("approved");
    expect(
      readChoice(new URLSearchParams("state=bad"), "state", states),
    ).toBeUndefined();
    expect(
      readChoice(new URLSearchParams("state="), "state", states),
    ).toBeUndefined();
    expect(readChoice(new URLSearchParams(), "state", states)).toBeUndefined();
  });

  it("falls back to a safe default", () => {
    expect(
      readEnum(
        new URLSearchParams("state=rejected"),
        "state",
        states,
        "pending",
      ),
    ).toBe("rejected");
    expect(
      readEnum(new URLSearchParams("state=bad"), "state", states, "pending"),
    ).toBe("pending");
    expect(readEnum(new URLSearchParams(), "state", states, "pending")).toBe(
      "pending",
    );
  });
});

describe("URL-backed sort helpers", () => {
  const sorts = ["name", "updated", "risk"] as const;

  it("reads supported sorts and falls back safely", () => {
    expect(readSort(new URLSearchParams("sort=risk"), sorts, "name")).toBe(
      "risk",
    );
    expect(readSort(new URLSearchParams("sort=bad"), sorts, "name")).toBe(
      "name",
    );
    expect(readSort(new URLSearchParams(), sorts, "name")).toBe("name");
  });

  it("writes non-default sorts and omits the default", () => {
    const params = new URLSearchParams("q=orders");
    expect(writeSort(params, "risk", "name")).toBe("q=orders&sort=risk");
    expect(writeSort(params, "name", "name")).toBe("q=orders");
    expect(writeSort(new URLSearchParams("sort=risk"), "name", "name")).toBe(
      "",
    );
  });
});

describe("URL-backed page helpers", () => {
  it("reads positive integer pages and ignores anything else", () => {
    expect(readPage(new URLSearchParams("page=3"))).toBe(3);
    expect(readPage(new URLSearchParams())).toBe(1);
    expect(readPage(new URLSearchParams("page=1"))).toBe(1);
    expect(readPage(new URLSearchParams("page=0"))).toBe(1);
    expect(readPage(new URLSearchParams("page=-2"))).toBe(1);
    expect(readPage(new URLSearchParams("page=1.5"))).toBe(1);
    expect(readPage(new URLSearchParams("page=abc"))).toBe(1);
    expect(readPage(new URLSearchParams("page="))).toBe(1);
    expect(readPage(new URLSearchParams("page=9999999999999999999"))).toBe(1);
    expect(readPage(new URLSearchParams("p=4"), "p")).toBe(4);
    expect(readPage(new URLSearchParams(), "p", 2)).toBe(2);
  });

  it("writes pages after the first and omits the first page", () => {
    const params = new URLSearchParams("q=orders");
    expect(writePage(params, 2)).toBe("q=orders&page=2");
    expect(writePage(params, 1)).toBe("q=orders");
    expect(writePage(new URLSearchParams("page=3"), 1)).toBe("");
    expect(writePage(params, 2, "p")).toBe("q=orders&p=2");
    expect(writePage(params, 2, "page", 2)).toBe("q=orders");
  });
});

describe("toSearch", () => {
  it("omits empty and absent values and keeps false and zero", () => {
    expect(
      toSearch({
        q: "orders",
        kind: undefined,
        category: "",
        page: 2,
        enabled: false,
        zero: 0,
        missing: null,
      }),
    ).toBe("q=orders&page=2&enabled=false&zero=0");
    expect(toSearch({})).toBe("");
    expect(toSearch({ q: "a b" })).toBe("q=a+b");
  });
});
