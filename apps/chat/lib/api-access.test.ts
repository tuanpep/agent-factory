import { expect, it } from "vitest";

import { isAllowed } from "./api-access";

it("forwards what Chat calls", () => {
  expect(isAllowed("GET", "/api/agents")).toBe(true);
  expect(isAllowed("GET", "/api/directory")).toBe(true);
  expect(isAllowed("POST", "/api/personal-agents/suggest")).toBe(true);
  expect(
    isAllowed("DELETE", "/api/personal-agents/agt_1-a/schedules/trg_1-a"),
  ).toBe(true);
  expect(isAllowed("POST", "/api/agents/agt_1-a/access-requests")).toBe(true);
  expect(isAllowed("GET", "/api/access-requests")).toBe(true);
  expect(isAllowed("POST", "/api/approvals/acr_1-a/approve")).toBe(true);
  expect(isAllowed("POST", "/api/approvals/acr_1-a/reject")).toBe(true);
  expect(isAllowed("POST", "/api/runs")).toBe(true);
  expect(isAllowed("GET", "/api/runs/run_1-a/ag-ui")).toBe(true);
  expect(isAllowed("GET", "/api/runs/run_1-a/events")).toBe(false);
  expect(isAllowed("POST", "/api/runs/run_1-a/feedback")).toBe(true);
  expect(isAllowed("GET", "/api/runs/run_1-a/writes")).toBe(true);
  expect(isAllowed("POST", "/api/runs/run_1-a/writes/eff_1-a/review")).toBe(
    true,
  );
  expect(isAllowed("GET", "/api/search")).toBe(true);
  expect(isAllowed("GET", "/api/artifacts")).toBe(true);
  expect(isAllowed("POST", "/api/artifacts/art_1-a/links")).toBe(true);
  expect(isAllowed("GET", "/api/artifacts/art_1-a/download")).toBe(true);
  expect(isAllowed("PATCH", "/api/sessions/session_1-a")).toBe(true);
  expect(isAllowed("DELETE", "/api/sessions/session_1-a")).toBe(true);
  expect(isAllowed("POST", "/api/sessions/session_1-a/files")).toBe(true);
  expect(isAllowed("GET", "/api/settings")).toBe(true);
  expect(isAllowed("PUT", "/api/settings")).toBe(false);
  expect(isAllowed("GET", "/api/settings/preferences")).toBe(true);
  expect(isAllowed("PATCH", "/api/settings/preferences")).toBe(true);
  expect(isAllowed("POST", "/api/permissions/per_1/reply")).toBe(true);
  expect(isAllowed("GET", "/api/inbox")).toBe(true);
  expect(isAllowed("GET", "/api/inbox/count")).toBe(true);
  expect(isAllowed("POST", "/api/inbox/ibx_1-a/read")).toBe(true);
  expect(isAllowed("POST", "/api/waits/per_1/reply")).toBe(true);
  expect(isAllowed("GET", "/api/memory")).toBe(true);
  expect(isAllowed("POST", "/api/memory/mem_1-a/approve")).toBe(true);
  expect(isAllowed("POST", "/api/memory/mem_1-a/discard")).toBe(true);
  expect(isAllowed("PATCH", "/api/memory/mem_1-a")).toBe(true);
  expect(isAllowed("GET", "/api/memory/mem_1-a/versions")).toBe(true);
  expect(isAllowed("DELETE", "/api/memory/mem_1-a")).toBe(true);
  expect(isAllowed("GET", "/api/memory/export")).toBe(true);
  expect(isAllowed("GET", "/api/memory/preferences")).toBe(true);
  expect(isAllowed("PATCH", "/api/memory/preferences")).toBe(true);
  expect(isAllowed("GET", "/api/knowledge")).toBe(true);
  expect(
    isAllowed("GET", "/api/knowledge/knb_1/documents/knd_1/download"),
  ).toBe(true);
  expect(
    isAllowed("POST", "/api/knowledge/knb_1/documents/from-artifact"),
  ).toBe(true);
  expect(isAllowed("GET", "/api/auth/sso/providers")).toBe(true);
  expect(isAllowed("POST", "/api/auth/sso/start")).toBe(true);
  expect(isAllowed("GET", "/api/auth/sso/callback")).toBe(true);
  expect(isAllowed("GET", "/api/auth/identities")).toBe(true);
  expect(isAllowed("DELETE", "/api/auth/identities")).toBe(true);
  expect(isAllowed("POST", "/api/auth/reauth")).toBe(true);
  expect(isAllowed("POST", "/api/auth/mfa/enroll")).toBe(true);
  expect(isAllowed("POST", "/api/auth/mfa/confirm")).toBe(true);
  expect(isAllowed("POST", "/api/auth/mfa/disable")).toBe(true);
  expect(isAllowed("POST", "/api/auth/mfa/verify")).toBe(true);
  expect(isAllowed("GET", "/api/auth/passkeys")).toBe(true);
  expect(isAllowed("POST", "/api/auth/passkeys/register/options")).toBe(true);
  expect(isAllowed("POST", "/api/auth/passkeys/register")).toBe(true);
  expect(isAllowed("DELETE", "/api/auth/passkeys")).toBe(true);
  expect(isAllowed("POST", "/api/auth/passkeys/signin/options")).toBe(true);
  expect(isAllowed("POST", "/api/auth/passkeys/signin")).toBe(true);
  expect(isAllowed("POST", "/api/auth/passkeys/mfa/options")).toBe(true);
  expect(isAllowed("POST", "/api/auth/passkeys/mfa/verify")).toBe(true);
  expect(isAllowed("POST", "/api/auth/forgot-password")).toBe(true);
  expect(isAllowed("POST", "/api/auth/invite/accept")).toBe(true);
  expect(isAllowed("POST", "/api/auth/reset/accept")).toBe(true);
});

it("keeps agent building out", () => {
  expect(isAllowed("POST", "/api/agents")).toBe(false);
  expect(isAllowed("GET", "/api/agents/agt_1")).toBe(false);
  expect(isAllowed("GET", "/api/agent-specs")).toBe(false);
  expect(isAllowed("GET", "/api/agents/agt_1/versions")).toBe(false);
  expect(isAllowed("GET", "/api/agents/agt_1/triggers")).toBe(false);
  expect(isAllowed("GET", "/api/agents/agt_1/keys")).toBe(false);
  expect(isAllowed("DELETE", "/api/agents/agt_1")).toBe(false);
  expect(isAllowed("GET", "/api/registry")).toBe(false);
  expect(isAllowed("GET", "/api/settings/ceiling")).toBe(false);
  expect(isAllowed("PUT", "/api/settings/ceiling")).toBe(false);
  expect(isAllowed("GET", "/api/runs/a%2F..%2Fregistry")).toBe(false);
});
