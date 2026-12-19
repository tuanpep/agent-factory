import type { Toolbox } from "@xone/contracts/toolbox";
import { render } from "@/test/render";
import { vi } from "vitest";

import { AuthProvider } from "@/app/_components/auth/auth-context";
import { Keys } from "@/app/_lib/keys";
import { clearClientCache, useResource } from "@/app/_lib/use-request";
import { ToolboxEditor } from "../editor/toolbox-editor";
import { VersionsPanel } from "./versions-panel";
import {
  admin,
  alice,
  detail,
  versionDetail,
  versionSummary,
} from "./versions-fixtures";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  validate: vi.fn(),
  importDocument: vi.fn(),
  secretList: vi.fn(),
  versions: vi.fn(),
  version: vi.fn(),
  reviews: vi.fn(),
  publish: vi.fn(),
  rollback: vi.fn(),
  submit: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
  catalog: vi.fn(),
}));

vi.mock("@/app/_lib/client", () => ({
  client: {
    toolbox: {
      list: (...args: unknown[]) => mocks.list(...args),
      get: (...args: unknown[]) => mocks.get(...args),
      update: (...args: unknown[]) => mocks.update(...args),
      create: (...args: unknown[]) => mocks.create(...args),
      remove: (...args: unknown[]) => mocks.remove(...args),
      validate: (...args: unknown[]) => mocks.validate(...args),
      import: (...args: unknown[]) => mocks.importDocument(...args),
      versions: (...args: unknown[]) => mocks.versions(...args),
      version: (...args: unknown[]) => mocks.version(...args),
      reviews: (...args: unknown[]) => mocks.reviews(...args),
      publish: (...args: unknown[]) => mocks.publish(...args),
      rollback: (...args: unknown[]) => mocks.rollback(...args),
      submit: (...args: unknown[]) => mocks.submit(...args),
      approve: (...args: unknown[]) => mocks.approve(...args),
      reject: (...args: unknown[]) => mocks.reject(...args),
    },
    secret: {
      list: (...args: unknown[]) => mocks.secretList(...args),
    },
    catalog: {
      tools: (...args: unknown[]) => mocks.catalog(...args),
    },
  },
}));

const nav = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  pathname: "/toolboxes/tbx_01900000-0000-7000-8000-000000000005",
  search: "tab=versions",
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

export { mocks };

export function renderEditor({
  user = admin,
  initial = detail(),
  probe = false,
}: {
  user?: typeof admin | typeof alice;
  initial?: Toolbox.Detail;
  probe?: boolean;
} = {}) {
  return render(
    <AuthProvider value={{ user, logout: vi.fn() }}>
      {probe && <ProbeList />}
      {probe && <ProbeDetail id={initial.id} />}
      {probe && <ProbeCatalog />}
      <ToolboxEditor detail={initial} />
    </AuthProvider>,
  );
}

function ProbeList() {
  useResource(Keys.toolbox.list, () => mocks.list());
  return null;
}

function ProbeDetail({ id }: { id: string }) {
  useResource(Keys.toolbox.detail(id), () => mocks.get(id));
  return null;
}

function ProbeCatalog() {
  useResource(Keys.catalog.tools(), () => mocks.catalog());
  return null;
}

export function renderPanel({
  user = admin,
  initial = detail(),
  expected = {
    draftVersion: initial.draftVersion,
    publishedVersion: initial.publishedVersion,
  },
  dirty = false,
  busy = false,
}: {
  user?: typeof admin | typeof alice;
  initial?: Toolbox.Detail;
  expected?: { draftVersion: number; publishedVersion: number | null };
  dirty?: boolean;
  busy?: boolean;
} = {}) {
  return render(
    <VersionsPanel
      detail={initial}
      user={user}
      expected={expected}
      dirty={dirty}
      busy={busy}
      onDetailChange={vi.fn()}
      onReviewChange={vi.fn()}
      onConflict={vi.fn()}
    />,
  );
}

export function resetVersionsTest() {
  clearClientCache();
  nav.search = "tab=versions";
  nav.replace.mockReset();
  nav.push.mockReset();
  mocks.list.mockReset().mockResolvedValue([]);
  mocks.get.mockReset().mockResolvedValue(detail());
  mocks.update.mockReset().mockResolvedValue(detail());
  mocks.create.mockReset().mockResolvedValue(detail());
  mocks.remove.mockReset().mockResolvedValue(undefined);
  mocks.validate
    .mockReset()
    .mockResolvedValue({ ok: true, errors: [], tools: [] });
  mocks.importDocument.mockReset();
  mocks.secretList.mockReset().mockResolvedValue([]);
  mocks.versions
    .mockReset()
    .mockResolvedValue([
      versionSummary(1, "published"),
      versionSummary(2, "published"),
      versionSummary(3, "draft"),
    ]);
  mocks.version
    .mockReset()
    .mockImplementation(async (_id: string, version: number) =>
      versionDetail(version, version === 3 ? "draft" : "published"),
    );
  mocks.reviews.mockReset().mockResolvedValue([]);
  mocks.publish.mockReset();
  mocks.rollback.mockReset();
  mocks.submit.mockReset();
  mocks.approve.mockReset();
  mocks.reject.mockReset();
  mocks.catalog.mockReset().mockResolvedValue([]);
}

export function cleanupVersionsTest() {
  clearClientCache();
}

export {
  ADMIN_ID,
  ALICE_ID,
  BOB_ID,
  DRAFT_HASH,
  PUBLISHED_HASH,
  REVIEW_ID,
  STAMP,
  TEST_ID,
  TOOLBOX_ID,
  admin,
  alice,
  detail,
  reviewRecord,
  spec,
  versionDetail,
  versionSummary,
} from "./versions-fixtures";
