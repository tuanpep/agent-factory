import { fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";

import { KnowledgePage } from "./knowledge-page";

const BASE_ID = "knb_01900000-0000-7000-8000-000000000001";
const DOCUMENT_ID = "knd_01900000-0000-7000-8000-000000000002";

let preview: unknown;

beforeEach(() => {
  vi.stubGlobal("fetch", (input: RequestInfo | URL) => {
    const url = String(input);
    const body = url.includes("/preview")
      ? preview
      : url.endsWith("/index")
        ? {
            knowledgeBaseID: BASE_ID,
            mode: "keyword",
            chunks: 1,
            documents: [
              {
                documentID: DOCUMENT_ID,
                name: "flights.txt",
                chunks: 1,
                uploadedAt: "2026-01-01T00:00:00.000Z",
                embedding: "off",
              },
            ],
          }
        : [
            {
              id: BASE_ID,
              name: "policy",
              description: "",
              visibility: "org",
              ownerID: "usr_01900000-0000-7000-8000-000000000003",
              documentCount: 1,
              createdAt: "2026-01-01T00:00:00.000Z",
              updatedAt: "2026-01-01T00:00:00.000Z",
            },
          ];
    return Promise.resolve(Response.json(body));
  });
});

afterEach(() => vi.unstubAllGlobals());

async function search() {
  render(<KnowledgePage />);
  fireEvent.change(await screen.findByLabelText("Question"), {
    target: { value: "flights" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview search" }));
}

it("shows the index status of the chosen bases", async () => {
  render(<KnowledgePage />);
  expect(await screen.findByText("flights.txt")).toBeInTheDocument();
  expect(screen.getByText("Keyword search only")).toBeInTheDocument();
});

it("says a searched base had no match", async () => {
  preview = {
    hits: [],
    sources: [{ knowledgeBaseID: BASE_ID, name: "policy", status: "searched" }],
  };
  await search();
  expect(await screen.findByText("No matching passages.")).toBeInTheDocument();
  expect(screen.queryByText(/Not searched/)).not.toBeInTheDocument();
});

it("tells an unavailable base apart from an empty result", async () => {
  preview = {
    hits: [],
    sources: [{ knowledgeBaseID: BASE_ID, status: "unavailable" }],
  };
  await search();
  expect(
    await screen.findByText(
      "Not searched, your runs cannot read: an unavailable base",
    ),
  ).toBeInTheDocument();
  expect(screen.queryByText("No matching passages.")).not.toBeInTheDocument();
});
