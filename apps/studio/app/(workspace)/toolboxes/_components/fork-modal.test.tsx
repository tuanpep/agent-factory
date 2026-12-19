import { Client } from "@xone/contracts/client";
import { Toolbox } from "@xone/contracts/toolbox";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { render } from "@/test/render";
import { clearClientCache } from "@/app/_lib/use-request";
import { ForkModal } from "./fork-modal";

const mocks = vi.hoisted(() => ({
  versions: vi.fn(),
  fork: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      versions: (...args: unknown[]) => mocks.versions(...args),
      fork: (...args: unknown[]) => mocks.fork(...args),
    },
  },
}));

const STAMP = "2026-01-01T00:00:00.000Z";
const TOOLBOX_ID = "tbx_01900000-0000-7000-8000-000000000001";
const FORK_ID = "tbx_01900000-0000-7000-8000-000000000002";
const HASH = "a".repeat(64);

function detail(): Toolbox.Detail {
  return Toolbox.Detail.parse({
    id: TOOLBOX_ID,
    spec: {
      name: "orders",
      description: "Read orders.",
      category: "sales",
      prefix: "orders",
      enabled: true,
      sources: [],
    },
    draftVersion: 2,
    draftHash: HASH,
    publishedVersion: 2,
    publishedHash: HASH,
    publishedAt: STAMP,
    lastTest: null,
    ownerID: null,
    ownerName: null,
    reviewState: null,
    review: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  });
}

beforeEach(() => {
  clearClientCache();
  mocks.versions.mockReset().mockResolvedValue([
    Toolbox.VersionSummary.parse({
      id: TOOLBOX_ID,
      version: 2,
      semver: "0.1.0",
      build: 2,
      status: "published",
      hash: HASH,
      note: null,
      revertedFrom: null,
      deprecatedAt: null,
      yankedAt: null,
      createdAt: STAMP,
      publishedAt: STAMP,
    }),
  ]);
  mocks.fork.mockReset();
});

afterEach(() => clearClientCache());

it("suggests fork defaults and sends the validated fork input", async () => {
  const forked = detail();
  mocks.fork.mockResolvedValue({ ...forked, id: FORK_ID });
  const onForked = vi.fn();
  render(
    <ForkModal
      opened
      detail={detail()}
      onClose={vi.fn()}
      onForked={onForked}
    />,
  );
  expect(await screen.findByLabelText(/^Name/)).toHaveValue("orders-fork");
  expect(screen.getByLabelText(/^Prefix/)).toHaveValue("orders-fork");
  fireEvent.change(screen.getByLabelText(/^Name/), {
    target: { value: "orders-copy" },
  });
  fireEvent.change(screen.getByLabelText(/^Prefix/), {
    target: { value: "orderscopy" },
  });
  fireEvent.change(screen.getByLabelText("Description"), {
    target: { value: "A fork." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create fork" }));
  await waitFor(() =>
    expect(mocks.fork).toHaveBeenCalledWith(TOOLBOX_ID, {
      name: "orders-copy",
      prefix: "orderscopy",
      description: "A fork.",
    }),
  );
  expect(onForked).toHaveBeenCalledWith(
    expect.objectContaining({ id: FORK_ID }),
  );
});

it("shows field issues and server failures", async () => {
  mocks.fork.mockRejectedValueOnce(
    new Client.Error(409, "Name taken", [
      { path: ["name"], message: "A toolbox named 'copy' already exists" },
    ]),
  );
  render(
    <ForkModal opened detail={detail()} onClose={vi.fn()} onForked={vi.fn()} />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Create fork" }));
  expect(
    await screen.findByText("A toolbox named 'copy' already exists"),
  ).toBeInTheDocument();
  expect(screen.getByText("Name taken")).toBeInTheDocument();
});
