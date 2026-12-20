import { Toolbox } from "@xone/contracts/toolbox";
import { ToolboxReview } from "@xone/contracts/toolbox-review";
import { describe, expect, it } from "vitest";

import {
  DEFAULT_REVIEW_FILTER,
  indexToolboxes,
  isReviewFilter,
  joinReviewQueue,
  parseReviewFilter,
  queueDecisionInput,
  reviewHref,
  reviewQueueQuery,
  reviewToolbox,
  toReviewSearch,
} from "./queue";

const STAMP = "2026-01-01T00:00:00.000Z";
const ALICE_ID = "usr_01900000-0000-7000-8000-000000000001";
const BOB_ID = "usr_01900000-0000-7000-8000-000000000002";
const ORDERS_ID = "tbx_01900000-0000-7000-8000-000000000001";
const FILES_ID = "tbx_01900000-0000-7000-8000-000000000002";
const MISSING_ID = "tbx_01900000-0000-7000-8000-000000000003";
const REVIEW_ID = "tbr_01900000-0000-7000-8000-000000000001";
const HASH = "a".repeat(64);

function summary(
  id: string,
  name: string,
  overrides: Partial<Toolbox.Summary> = {},
): Toolbox.Summary {
  return Toolbox.Summary.parse({
    id,
    name,
    description: "",
    category: "common",
    prefix: name,
    enabled: true,
    draftVersion: 1,
    publishedVersion: 1,
    publishedOperations: [],
    ownerID: ALICE_ID,
    ownerName: "Alice",
    reviewState: null,
    updatedAt: STAMP,
    ...overrides,
  });
}

function review(
  overrides: Partial<ToolboxReview.Record> = {},
): ToolboxReview.Record {
  return ToolboxReview.Record.parse({
    id: REVIEW_ID,
    toolboxID: ORDERS_ID,
    version: 3,
    hash: HASH,
    submitterID: BOB_ID,
    submitterName: "Bob",
    state: "pending",
    note: "Please review",
    decisionNote: null,
    reviewerID: null,
    reviewerName: null,
    publishedVersion: null,
    createdAt: STAMP,
    decidedAt: null,
    ...overrides,
  });
}

describe("review URL state", () => {
  it("defaults to pending and accepts every allowed state including all", () => {
    expect(parseReviewFilter(new URLSearchParams())).toBe(
      DEFAULT_REVIEW_FILTER,
    );
    expect(parseReviewFilter(new URLSearchParams("state="))).toBe("pending");
    for (const state of [
      "pending",
      "approved",
      "rejected",
      "superseded",
      "all",
    ]) {
      expect(parseReviewFilter(new URLSearchParams(`state=${state}`))).toBe(
        state,
      );
      expect(isReviewFilter(state)).toBe(true);
    }
  });

  it("ignores unknown states and keys, and serializes only the state filter", () => {
    expect(
      parseReviewFilter(new URLSearchParams("state=bogus&q=ignored")),
    ).toBe("pending");
    expect(isReviewFilter("bogus")).toBe(false);
    expect(isReviewFilter(undefined)).toBe(false);
    expect(
      toReviewSearch(
        parseReviewFilter(new URLSearchParams("state=rejected&unknown=1")),
      ),
    ).toBe("state=rejected");
    expect(toReviewSearch("pending")).toBe("");
    expect(toReviewSearch("approved")).toBe("state=approved");
    expect(toReviewSearch("rejected")).toBe("state=rejected");
    expect(toReviewSearch("superseded")).toBe("state=superseded");
    expect(toReviewSearch("all")).toBe("state=all");
  });

  it("maps the state filter to the queue query, omitting all", () => {
    expect(reviewQueueQuery("pending")).toEqual({ state: "pending" });
    expect(reviewQueueQuery("approved")).toEqual({ state: "approved" });
    expect(reviewQueueQuery("rejected")).toEqual({ state: "rejected" });
    expect(reviewQueueQuery("superseded")).toEqual({ state: "superseded" });
    const all = reviewQueueQuery("all");
    expect(all).toEqual({});
    expect(all).not.toHaveProperty("state");
  });
});

describe("queue decisions", () => {
  it("uses the reviewed draft version, trims the note and omits published", () => {
    const withNote = queueDecisionInput({ version: 4 }, "  looks good  ");
    expect(withNote).toEqual({
      input: { note: "looks good", expectedDraftVersion: 4 },
    });
    if ("input" in withNote) {
      expect(Object.keys(withNote.input).sort()).toEqual([
        "expectedDraftVersion",
        "note",
      ]);
      expect(withNote.input).not.toHaveProperty("expectedPublishedVersion");
    }

    const blank = queueDecisionInput({ version: 4 }, "   ");
    expect(blank).toEqual({ input: { expectedDraftVersion: 4 } });
    if ("input" in blank) {
      expect(blank.input).not.toHaveProperty("note");
      expect(blank.input).not.toHaveProperty("expectedPublishedVersion");
    }
  });

  it("returns issues for an over-long note or invalid draft version", () => {
    const tooLong = queueDecisionInput({ version: 4 }, "x".repeat(501));
    expect(tooLong).toHaveProperty("issues");
    if ("issues" in tooLong) expect(tooLong.issues).toHaveProperty("note");

    const invalidVersion = queueDecisionInput({ version: 0 }, "ok");
    expect(invalidVersion).toHaveProperty("issues");
    if ("issues" in invalidVersion) {
      expect(invalidVersion.issues).toHaveProperty("expectedDraftVersion");
    }
  });
});

describe("toolbox summary joins", () => {
  const index = indexToolboxes([
    summary(ORDERS_ID, "orders", { prefix: "orders" }),
    summary(FILES_ID, "files", {
      prefix: "files",
      ownerID: null,
      ownerName: null,
    }),
  ]);

  it("resolves name, prefix and owner from summaries and owner IDs", () => {
    expect(reviewToolbox(index, ORDERS_ID)).toMatchObject({
      name: "orders",
      prefix: "orders",
      owner: "Alice",
    });
    expect(reviewToolbox(index, FILES_ID)).toMatchObject({
      name: "files",
      prefix: "files",
      owner: null,
      summary: expect.objectContaining({ id: FILES_ID }),
    });
  });

  it("falls back to IDs when a toolbox summary is missing", () => {
    expect(reviewToolbox(index, MISSING_ID)).toEqual({
      summary: undefined,
      name: MISSING_ID,
      prefix: null,
      owner: null,
    });
    const rows = joinReviewQueue(index, [
      review(),
      review({
        id: "tbr_01900000-0000-7000-8000-000000000002",
        toolboxID: MISSING_ID,
        version: 1,
      }),
    ]);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.toolbox.name).toBe("orders");
    expect(rows[1]?.toolbox.name).toBe(MISSING_ID);
    expect(rows[1]?.toolbox.prefix).toBeNull();
    expect(rows[1]?.review.toolboxID).toBe(MISSING_ID);
  });

  it("links draft reviews to Versions and change request reviews to Changes", () => {
    expect(reviewHref(review())).toBe(`/toolboxes/${ORDERS_ID}?tab=versions`);
    const changeID = "crq_01900000-0000-7000-8000-000000000001";
    expect(reviewHref(review({ changeID, revision: 2 }))).toBe(
      `/toolboxes/${ORDERS_ID}?tab=changes&change=${changeID}`,
    );
  });
});
