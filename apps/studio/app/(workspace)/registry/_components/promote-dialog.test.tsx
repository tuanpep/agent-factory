import { Registry } from "@xone/contracts/registry";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { RegistryEditor } from "./registry-editor";

const SKILL_ID = "skl_01900000-0000-7000-8000-000000000011";
const STAMP = "2026-01-15T10:30:00.000Z";

const nav = vi.hoisted(() => ({ search: "tab=versions" }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/registry",
  useSearchParams: () => new URLSearchParams(nav.search),
}));

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function skill(): Registry.Item {
  return Registry.Item.parse({
    id: SKILL_ID,
    kind: "skill",
    name: "travel-policy",
    description: "Board policy",
    category: "travel",
    createdAt: STAMP,
    updatedAt: STAMP,
    spec: { body: "Read this.", files: [] },
  });
}

beforeEach(() => {
  clearClientCache();
  nav.search = "tab=versions";
});

afterEach(() => {
  clearClientCache();
  vi.unstubAllGlobals();
});

// No race: the whole editor and its dialog, about 0.7 s idle and over 5 s on a loaded machine.
const SLOW_RENDER = 20_000;

it(
  "opens promote dialog with checks, requireTests toggle and override after gate failure",
  async () => {
    let gate = { requireTests: false };
    let labels: Record<string, number> = {};
    const versions = [
      Registry.VersionSummary.parse({
        itemID: SKILL_ID,
        version: 1,
        hash: "a".repeat(64),
        changelog: "Initial",
        author: "alice",
        createdAt: STAMP,
      }),
      Registry.VersionSummary.parse({
        itemID: SKILL_ID,
        version: 2,
        hash: "b".repeat(64),
        changelog: null,
        author: "system",
        createdAt: STAMP,
      }),
    ];

    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith(`/api/registry/${SKILL_ID}/versions`)) {
          return json(versions);
        }
        if (
          url.includes(`/api/registry/${SKILL_ID}/versions/`) &&
          url.includes("/diff/")
        ) {
          return json({ fields: [], files: [] });
        }
        if (
          url.endsWith(`/api/registry/${SKILL_ID}`) &&
          (!init || !init.method || init.method === "GET")
        ) {
          return json({ ...skill(), labels });
        }
        if (
          url.endsWith(`/api/registry/${SKILL_ID}/checks`) &&
          init?.method === "POST"
        ) {
          return json([
            { level: "warning", path: "body", message: "Body is short" },
          ]);
        }
        if (
          url.includes(`/api/registry/${SKILL_ID}/labels/`) &&
          url.endsWith("/gate")
        ) {
          if (init?.method === "PUT") {
            gate = JSON.parse(String(init.body)) as { requireTests: boolean };
            return json(gate);
          }
          return json(gate);
        }
        if (
          url.includes(`/api/registry/${SKILL_ID}/labels/`) &&
          init?.method === "PUT"
        ) {
          const body = JSON.parse(String(init.body)) as {
            version: number;
            override?: { reason: string };
          };
          if (gate.requireTests && !body.override) {
            return json(
              {
                error: {
                  code: "bad_request",
                  message:
                    "Label 'production' requires passing agent tests; 1 case(s) failed",
                  fields: [
                    {
                      path: ["gate"],
                      message:
                        "Label 'production' requires passing agent tests; 1 case(s) failed",
                    },
                    {
                      path: ["gate", "tests"],
                      message:
                        "Agent 'follower' case 'refund-ok': answer lacked refunded",
                    },
                  ],
                },
              },
              400,
            );
          }
          const label = url.split("/labels/")[1]!;
          labels = { ...labels, [label]: body.version };
          return json({ ...skill(), labels });
        }
        return json({ error: { code: "not_found", message: url } }, 404);
      },
    );
    vi.stubGlobal("fetch", fetchMock);

    render(
      <RegistryEditor
        detail={skill()}
        usage={{
          agents: [
            {
              id: "agt_01900000-0000-7000-8000-000000000004",
              name: "follower",
              ref: { label: "production" },
              resolvedVersion: 1,
              versionsBehind: 0,
            },
          ],
          ceiling: false,
        }}
      />,
    );

    await screen.findByRole("button", { name: "Details of v2" });
    fireEvent.click(screen.getByRole("button", { name: "Actions for v2" }));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Promote production to v2" }),
    );

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Static checks")).toBeInTheDocument();
    await waitFor(() =>
      expect(within(dialog).getByText(/Body is short/i)).toBeInTheDocument(),
    );
    expect(within(dialog).getByText("follower")).toBeInTheDocument();

    const requireSwitch = within(dialog).getByRole("switch", {
      name: /Require agent tests/i,
    });
    fireEvent.click(requireSwitch);
    await waitFor(() => expect(gate.requireTests).toBe(true));

    fireEvent.click(within(dialog).getByRole("button", { name: "Promote" }));
    expect(
      await within(dialog).findByText(/answer lacked refunded/i),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByLabelText(/Override reason/i),
    ).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText(/Override reason/i), {
      target: { value: "Ship hotfix anyway" },
    });
    fireEvent.click(
      within(dialog).getByRole("button", { name: /Promote with override/i }),
    );
    await waitFor(() => expect(labels.production).toBe(2));
  },
  SLOW_RENDER,
);
