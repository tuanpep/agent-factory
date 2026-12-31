import { expect, it } from "vitest";

import { parseApprovalFilter, subjectHref, toApprovalSearch } from "./queue";

it("defaults the queue to pending reviews", () => {
  expect(parseApprovalFilter(new URLSearchParams())).toBe("pending");
  expect(parseApprovalFilter(new URLSearchParams("state=all"))).toBe("all");
  expect(toApprovalSearch("pending")).toBe("");
  expect(toApprovalSearch("approved")).toBe("state=approved");
});

it("opens the Studio page that owns each review", () => {
  expect(
    subjectHref({
      id: "chr_1",
      kind: "agent",
      subjectID: "agt_1",
      subjectName: "Helper",
      version: 1,
      hash: "a",
      submitterID: "usr_1",
      submitterName: "Ada",
      state: "pending",
      note: null,
      decisionNote: null,
      reviewerID: null,
      reviewerName: null,
      publishedVersion: null,
      createdAt: "2026-01-01T00:00:00.000Z",
      decidedAt: null,
    }),
  ).toBe("/agents/agt_1");
});
