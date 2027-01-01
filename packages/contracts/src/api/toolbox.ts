export * as ToolboxRoutes from "./toolbox"

import { z } from "zod"

import { McpApp } from "../mcp-app"
import { Catalog } from "../catalog"
import { Marketplace } from "../marketplace"
import { OpenApi } from "../openapi"
import { Toolbox } from "../toolbox"
import { ToolboxManifest } from "../toolbox-manifest"
import { ToolboxReview } from "../toolbox-review"
import { Workspace } from "../workspace"

/** Re-reads a new OpenAPI document into an openapi source, keeping its overlay. */
export const SyncInput = z.object({
  document: z.unknown(),
  expectedDraftVersion: z.number().int().positive().optional(),
})
export type SyncInput = z.infer<typeof SyncInput>

/** One operation added, removed or changed by the sync. Unchanged operations are omitted. */
export const SyncChange = z.object({
  name: z.string(),
  before: Toolbox.HttpOperation.nullable(),
  after: Toolbox.HttpOperation.nullable(),
})
export type SyncChange = z.infer<typeof SyncChange>

export const SyncResult = z.object({
  detail: Toolbox.Detail,
  diff: z.array(SyncChange),
})
export type SyncResult = z.infer<typeof SyncResult>

export const catalog = {
  tools: {
    method: "GET",
    path: "/api/catalog/tools",
    query: Catalog.Query,
    response: z.array(Catalog.Tool),
  },
  categories: {
    method: "GET",
    path: "/api/catalog/categories",
    query: Workspace.ListQuery,
    response: z.array(Catalog.CategoryCount),
  },
} as const

export const marketplace = {
  list: { method: "GET", path: "/api/marketplace", response: z.array(Marketplace.Entry) },
  get: { method: "GET", path: "/api/marketplace/:entryID", response: Marketplace.Entry },
  /** Copies the curated entry into a toolbox draft. Returns the existing toolbox when this install already has it. */
  add: { method: "POST", path: "/api/marketplace/:entryID/add", response: Marketplace.Added },
  /** Creates an HTTP or MCP toolbox draft from a guided form. Never publishes. */
  custom: {
    method: "POST",
    path: "/api/marketplace/custom",
    body: Marketplace.CustomInput,
    response: Marketplace.Added,
  },
} as const

export const toolbox = {
  list: {
    method: "GET",
    path: "/api/toolboxes",
    query: z.object({ workspaceID: z.string().optional() }),
    response: z.array(Toolbox.Summary),
  },
  create: { method: "POST", path: "/api/toolboxes", body: Toolbox.Input, response: Toolbox.Detail },
  get: { method: "GET", path: "/api/toolboxes/:toolboxID", response: Toolbox.Detail },
  update: {
    method: "PUT",
    path: "/api/toolboxes/:toolboxID",
    body: Toolbox.UpdateInput,
    response: Toolbox.Detail,
  },
  remove: { method: "DELETE", path: "/api/toolboxes/:toolboxID" },
  validate: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/validate",
    response: Toolbox.Validation,
  },
  test: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/test",
    body: Toolbox.TestInput,
    response: Toolbox.TestResult,
  },
  /** Opens a fresh MCP connection to the saved source and lists its tools, without changing anything. */
  testSource: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/sources/test",
    body: Toolbox.SourceTestInput,
    response: Toolbox.SourceTestResult,
  },
  /** Re-reads an MCP source into a new draft and returns the tool-definition diff against the published version. */
  syncMcp: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/sync",
    body: Toolbox.SyncInput,
    response: Toolbox.SyncResult,
  },
  publish: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/publish",
    body: Toolbox.PublishInput,
    response: Toolbox.Detail,
  },
  versions: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/versions",
    response: z.array(Toolbox.VersionSummary),
  },
  version: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/versions/:version",
    response: Toolbox.VersionDetail,
  },
  diff: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/versions/:from/diff/:to",
    response: Toolbox.Diff,
  },
  deprecate: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/versions/:version/deprecate",
    response: Toolbox.VersionDetail,
  },
  yank: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/versions/:version/yank",
    response: Toolbox.VersionDetail,
  },
  undeprecate: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/versions/:version/undeprecate",
    response: Toolbox.VersionDetail,
  },
  rollback: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/rollback",
    body: Toolbox.RollbackInput,
    response: Toolbox.Detail,
  },
  import: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/import",
    body: OpenApi.Input,
    response: OpenApi.Result,
  },
  /** Re-reads an OpenAPI document into the named source, re-applies its overlay and returns the new draft and diff. */
  sync: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/sources/:sourceID/sync",
    body: SyncInput,
    response: SyncResult,
  },
  /** Create a toolbox or update the target toolbox's draft from a portable manifest. Never publishes. */
  importManifest: {
    method: "POST",
    path: "/api/toolboxes/import",
    body: ToolboxManifest.ImportInput,
    response: Toolbox.Detail,
  },
  /** Export a toolbox manifest, optionally for one stored version instead of the latest draft. */
  export: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/export",
    query: ToolboxManifest.ExportQuery,
    response: ToolboxManifest.Info,
  },
  submit: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/submit",
    body: ToolboxReview.SubmitInput,
    response: ToolboxReview.Record,
  },
  reviews: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/reviews",
    response: z.array(ToolboxReview.Record),
  },
  approve: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/reviews/:reviewID/approve",
    body: ToolboxReview.DecideInput,
    response: Toolbox.Detail,
  },
  reject: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/reviews/:reviewID/reject",
    body: ToolboxReview.DecideInput,
    response: ToolboxReview.Record,
  },
  changes: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/changes",
    query: ToolboxReview.ChangeListQuery,
    response: z.array(Toolbox.ChangeRequest),
  },
  openChange: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/changes",
    body: Toolbox.OpenChangeInput,
    response: Toolbox.ChangeRequest,
  },
  change: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/changes/:changeID",
    response: Toolbox.ChangeRequest,
  },
  updateChange: {
    method: "PUT",
    path: "/api/toolboxes/:toolboxID/changes/:changeID",
    body: Toolbox.UpdateChangeInput,
    response: Toolbox.ChangeRequest,
  },
  runChecks: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/changes/:changeID/checks",
    body: Toolbox.CheckInput,
    response: z.array(Toolbox.Check),
  },
  submitChange: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/changes/:changeID/submit",
    body: ToolboxReview.ChangeSubmitInput,
    response: Toolbox.ChangeRequest,
  },
  approveChange: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/changes/:changeID/approve",
    body: ToolboxReview.ChangeDecideInput,
    response: Toolbox.ChangeRequest,
  },
  rejectChange: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/changes/:changeID/reject",
    body: ToolboxReview.ChangeDecideInput,
    response: Toolbox.ChangeRequest,
  },
  rebaseChange: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/changes/:changeID/rebase",
    body: ToolboxReview.ChangeRebaseInput,
    response: Toolbox.ChangeRequest,
  },
  /** Turn MCP apps of a toolbox on or off and approve the hosts they may reach. Admins only. */
  apps: {
    method: "PUT",
    path: "/api/toolboxes/:toolboxID/apps",
    body: McpApp.Settings,
    response: Toolbox.Detail,
  },
  /** The stored HTML of one app, so that what is reviewed is what runs. */
  appResource: {
    method: "GET",
    path: "/api/toolboxes/:toolboxID/apps/:hash",
    response: z.object({ html: z.string() }),
  },
  maintainers: {
    method: "PUT",
    path: "/api/toolboxes/:toolboxID/maintainers",
    body: Toolbox.MaintainersInput,
    response: Toolbox.Detail,
  },
  fork: {
    method: "POST",
    path: "/api/toolboxes/:toolboxID/fork",
    body: Toolbox.ForkInput,
    response: Toolbox.Detail,
  },
} as const

export const review = {
  queue: {
    method: "GET",
    path: "/api/toolbox-reviews",
    query: ToolboxReview.ListQuery,
    response: z.array(ToolboxReview.Record),
  },
} as const
