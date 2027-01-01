import type { AgentSpec } from "@xone/contracts/agent-spec";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { clearClientCache } from "@/app/_lib/use-request";
import { render } from "@/test/render";
import { AgentReleasePanel } from "./release-panel";

const AGENT_ID = "agt_01900000-0000-7000-8000-000000000004";
const CASE_ID = "ats_01900000-0000-7000-8000-000000000001";
const RUN_ID = "atr_01900000-0000-7000-8000-000000000001";
const REPORT_ID = "rrp_01900000-0000-7000-8000-000000000001";
const STAMP = "2026-01-15T10:30:00.000Z";

const side = (status: string, cost: number) => ({
  runID: RUN_ID,
  status,
  cost,
  latencyMs: 10,
  failures: status === "failed" ? ["The answer does not contain yes"] : [],
});

const report = (blockers: string[]) => ({
  id: REPORT_ID,
  agentID: AGENT_ID,
  label: "production",
  baseline: { version: 1 },
  candidate: { version: 2 },
  revision: 1,
  model: "scripted",
  compiler: 1,
  policy: null,
  policyHash: null,
  cases: [
    {
      caseID: CASE_ID,
      name: "Refund stays within limit",
      critical: true,
      baseline: side("passed", 0.01),
      candidate: side(blockers.length ? "failed" : "passed", 0.03),
      outcome: blockers.length ? "regressed" : "passed",
      costDelta: 0.02,
      latencyDeltaMs: 0,
    },
  ],
  summary: {
    regressions: blockers.length,
    missing: 0,
    failedCritical: blockers.length,
    costDelta: 0.02,
  },
  blockers,
  createdBy: "system",
  createdAt: STAMP,
});

const movement = {
  agentID: AGENT_ID,
  label: "production",
  revision: 2,
  version: 2,
  previousVersion: 1,
  actor: "owner",
  createdAt: STAMP,
};

const evidence = {
  format: 1,
  agent: { id: AGENT_ID, name: "orders" },
  version: 2,
  publishedAt: STAMP,
  contentHash: "abc",
  releaseDigest: "not recorded",
  builtBy: {
    publishedBy: { id: "owner", name: "Owner" },
    contributors: "not recorded",
    incomplete: false,
  },
  approval: "not recorded",
  rejection: "not recorded",
  owner: "not recorded",
  models: "not recorded",
  data: "not recorded",
  tests: { runs: "not recorded", releaseReports: "not recorded" },
  releases: "not recorded",
  changes: { changelog: "not recorded", previousVersion: null, fields: [] },
};

const sent: { url: string; body: unknown }[] = [];

function serve(blockers: string[], history: unknown[] = []) {
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (init?.method === "PUT")
      sent.push({ url: input, body: JSON.parse(String(init.body)) });
    const data = input.endsWith("release-policy")
      ? { policy: { labels: ["production"] } }
      : input.endsWith("release-reports")
        ? [report(blockers)]
        : input.endsWith("release-history")
          ? history
          : { label: "production", version: 2 };
    return new Response(JSON.stringify(data), {
      headers: { "Content-Type": "application/json" },
    });
  });
}

const renderPanel = (production: number) =>
  render(
    <AgentReleasePanel
      agentID={AGENT_ID}
      versions={[]}
      labels={{ production }}
      onMoved={async () => {}}
    />,
  );

beforeEach(() => {
  clearClientCache();
  sent.length = 0;
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

it("shows the comparison and refuses promotion while something blocks it", async () => {
  serve(["Critical case 'Refund stays within limit' failed"]);
  renderPanel(1);

  expect(await screen.findByText("Refund stays within limit")).toBeTruthy();
  expect(screen.getByText("Regressed")).toBeTruthy();
  expect(screen.getByText("$+0.0200")).toBeTruthy();
  expect(
    screen.getByText("Critical case 'Refund stays within limit' failed"),
  ).toBeTruthy();
  expect(
    screen
      .getByRole("button", { name: "Promote v2 to production" })
      .hasAttribute("disabled"),
  ).toBe(true);
});

it("promotes with the report and restores the previous release", async () => {
  serve([]);
  renderPanel(1);
  fireEvent.click(
    await screen.findByRole("button", { name: "Promote v2 to production" }),
  );
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]!.body).toEqual({
    version: 2,
    expectedVersion: 1,
    expectedRevision: 1,
    reportID: REPORT_ID,
  });

  clearClientCache();
  serve([], [movement]);
  renderPanel(2);
  fireEvent.click(
    await screen.findByRole("button", {
      name: "Restore previous release v1",
    }),
  );
  await waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]!.body).toMatchObject({
    version: 1,
    expectedVersion: 2,
    expectedRevision: 2,
  });
});

it("saves the evidence of one version as a file", async () => {
  const asked: string[] = [];
  const saved: string[] = [];
  serve([]);
  const served = globalThis.fetch;
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    if (!input.endsWith("/evidence")) return served(input, init);
    asked.push(input);
    return new Response(JSON.stringify(evidence), {
      headers: { "Content-Type": "application/json" },
    });
  });
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: () => "blob:evidence",
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    configurable: true,
    value: () => {},
  });
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });

  render(
    <AgentReleasePanel
      agentID={AGENT_ID}
      versions={[{ version: 2 } as AgentSpec.VersionSummary]}
      labels={{ production: 2 }}
      readOnly
      onMoved={async () => {}}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Export evidence" }),
  );
  await waitFor(() => expect(saved).toEqual([`evidence-${AGENT_ID}-v2.json`]));
  expect(asked[0]).toContain(`/api/agents/${AGENT_ID}/versions/2/evidence`);
});
