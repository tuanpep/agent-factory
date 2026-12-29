export * as RegistryRoutes from "./registry"

import { z } from "zod"

import { AgentPlugin } from "../agent-plugin"
import { Audit } from "../audit"
import { Guardrail } from "../guardrail"
import { Manifest } from "../manifest"
import { Registry } from "../registry"
import { Workspace } from "../workspace"

export const registry = {
  list: {
    method: "GET",
    path: "/api/registry",
    query: Registry.ListQuery,
    response: z.array(Registry.Summary),
  },
  /** Every item with its spec and labels in one response. Outside `/api/registry/` so it is never read as an ID. */
  items: {
    method: "GET",
    path: "/api/registry-items",
    query: z.object({ workspaceID: Registry.ListQuery.shape.workspaceID }),
    response: z.array(Registry.Item),
  },
  create: { method: "POST", path: "/api/registry", body: Registry.Input, response: Registry.Item },
  get: { method: "GET", path: "/api/registry/:itemID", response: Registry.Item },
  /** Refused when `kind` or an MCP server's `prefix` changes. */
  update: { method: "PUT", path: "/api/registry/:itemID", body: Registry.UpdateInput, response: Registry.Item },
  versions: {
    method: "GET",
    path: "/api/registry/:itemID/versions",
    response: z.array(Registry.VersionSummary),
  },
  version: {
    method: "GET",
    path: "/api/registry/:itemID/versions/:version",
    response: Registry.Version,
  },
  /** Publish the saved draft as the next immutable version; `latest` moves to it. */
  publish: {
    method: "POST",
    path: "/api/registry/:itemID/versions",
    body: Registry.PublishInput,
    response: Registry.Version,
  },
  /** Mark a published version deprecated; it stays readable but warns when referenced. */
  deprecate: {
    method: "POST",
    path: "/api/registry/:itemID/versions/:version/deprecate",
    body: Registry.DeprecateInput,
    response: Registry.Version,
  },
  /** Release audit for one item, oldest first. */
  releases: {
    method: "GET",
    path: "/api/registry/:itemID/releases",
    response: z.array(Audit.RegistryRelease),
  },
  diff: {
    method: "GET",
    path: "/api/registry/:itemID/versions/:from/diff/:to",
    response: Registry.Diff,
  },
  /** Static checks for the current draft (or a version when the server accepts one). */
  checks: {
    method: "POST",
    path: "/api/registry/:itemID/checks",
    response: z.array(Registry.Check),
  },
  /** Move a label to a published version; `latest` is reserved. Gated labels need passing tests or an override. */
  promote: {
    method: "PUT",
    path: "/api/registry/:itemID/labels/:label",
    body: Registry.PromoteInput,
    response: Registry.Item,
  },
  /** Read the promotion gate for one label. */
  getLabelGate: {
    method: "GET",
    path: "/api/registry/:itemID/labels/:label/gate",
    response: Registry.LabelGate,
  },
  /** Set whether promote requires agent test cases of followers to pass. */
  labelGate: {
    method: "PUT",
    path: "/api/registry/:itemID/labels/:label/gate",
    body: Registry.LabelGate,
    response: Registry.LabelGate,
  },
  /** Replace a registry item's maintainers. */
  maintainers: {
    method: "PUT",
    path: "/api/registry/:itemID/maintainers",
    body: Registry.MaintainersInput,
    response: Registry.Item,
  },
  changes: {
    method: "GET",
    path: "/api/registry/:itemID/changes",
    query: Registry.ChangeListQuery,
    response: z.array(Registry.ChangeRequest),
  },
  openChange: {
    method: "POST",
    path: "/api/registry/:itemID/changes",
    body: Registry.OpenChangeInput,
    response: Registry.ChangeRequest,
  },
  change: {
    method: "GET",
    path: "/api/registry/:itemID/changes/:changeID",
    response: Registry.ChangeRequest,
  },
  updateChange: {
    method: "PUT",
    path: "/api/registry/:itemID/changes/:changeID",
    body: Registry.UpdateChangeInput,
    response: Registry.ChangeRequest,
  },
  submitChange: {
    method: "POST",
    path: "/api/registry/:itemID/changes/:changeID/submit",
    body: Registry.ChangeSubmitInput,
    response: Registry.ChangeRequest,
  },
  approveChange: {
    method: "POST",
    path: "/api/registry/:itemID/changes/:changeID/approve",
    body: Registry.ChangeDecideInput,
    response: Registry.ChangeRequest,
  },
  rejectChange: {
    method: "POST",
    path: "/api/registry/:itemID/changes/:changeID/reject",
    body: Registry.ChangeDecideInput,
    response: Registry.ChangeRequest,
  },
  rebaseChange: {
    method: "POST",
    path: "/api/registry/:itemID/changes/:changeID/rebase",
    body: Registry.ChangeRebaseInput,
    response: Registry.ChangeRequest,
  },
  /** Refused while an agent uses the item or it is the ceiling. */
  remove: { method: "DELETE", path: "/api/registry/:itemID" },
  usage: { method: "GET", path: "/api/registry/:itemID/usage", response: Registry.Usage },
  /** Guardrails only: evaluate the saved guardrail against sample content without changing anything. */
  testGuardrail: {
    method: "POST",
    path: "/api/registry/:itemID/guardrail/test",
    body: Guardrail.TestInput,
    response: Guardrail.TestResult,
  },
  categories: {
    method: "GET",
    path: "/api/categories",
    query: Workspace.ListQuery,
    response: z.array(Registry.CategoryCount),
  },
  /**
   * Skills only. The body is the file itself (not JSON), sent with its own Content-Type, at most
   * `Registry.MAX_FILE_BYTES`. Its name goes URI-encoded in the `FILE_NAME_HEADER` header, which also keeps other
   * sites from posting files (a custom header needs a preflight). Its text is extracted before anything is stored.
   */
  upload: { method: "POST", path: "/api/registry/:itemID/files", response: Registry.SkillFile },
  /** Answers with the original bytes. */
  download: { method: "GET", path: "/api/registry/:itemID/files/:fileID" },
  fileText: { method: "GET", path: "/api/registry/:itemID/files/:fileID/text", response: Registry.FileText },
  removeFile: { method: "DELETE", path: "/api/registry/:itemID/files/:fileID" },
  /** Export a skill, prompt or policy manifest; omitted `version` exports the current draft. */
  export: {
    method: "GET",
    path: "/api/registry/:itemID/export",
    query: Manifest.RegistryExportQuery,
    response: Manifest.RegistryManifest,
  },
  /** Import a skill, prompt or policy manifest as a draft; never publishes or moves a label. */
  import: {
    method: "POST",
    path: "/api/registry/import",
    body: Manifest.RegistryImportInput,
    response: Registry.Item,
  },
} as const

/**
 * Agent Plugins packages: imported as drafts, or exported from published skills and MCP servers. No route here
 * publishes or contacts a server a package names.
 */
export const plugin = {
  preview: { method: "POST", path: "/api/plugins/preview", body: AgentPlugin.Upload, response: AgentPlugin.Preview },
  apply: { method: "POST", path: "/api/plugins/apply", body: AgentPlugin.ApplyInput, response: AgentPlugin.Preview },
  export: {
    method: "GET",
    path: "/api/plugins/export",
    query: AgentPlugin.ExportQuery,
    response: AgentPlugin.Export,
  },
} as const
