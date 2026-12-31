export * as Manifest from "./manifest"

import { z } from "zod"

import { Agent } from "./agent"
import { AgentSpec } from "./agent-spec"
import { Id } from "./id"
import { Memory } from "./memory"
import { Permission } from "./permission"
import { Provider } from "./provider"
import { Registry } from "./registry"
import { Toolbox } from "./toolbox"

/** API version of a policy YAML manifest. */
export const POLICY_API_VERSION = "xone.dev/policy/v1"

/** API version of an agent YAML manifest. */
export const AGENT_API_VERSION = "xone.dev/agent/v1"

const Name = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _")

/** Label name a reference resolves through; matches the category slug rules. */
const Label = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(40)

const PositiveVersion = z.number().int().positive()

/** A published version number in SKILL.md metadata is a decimal string. */
const VersionString = z.string().regex(/^[1-9][0-9]*$/, "Use a decimal version such as 3")

/** Lowercase hex SHA-256 of a version's canonical content, matching `builder/src/hash.ts`. */
const Hash = z.string().regex(/^[0-9a-f]{64}$/, "Use the lowercase hex SHA-256 content hash")

/** One attached file of a skill: its path relative to the skill folder and base64-encoded bytes. */
export const SkillFile = z.strictObject({
  name: z.string().min(1),
  content: z.string(),
})
export type SkillFile = z.infer<typeof SkillFile>

/**
 * Why the attached file names of one skill cannot be used, at most one reason per name. A name is a relative POSIX
 * path inside the skill folder, so writing an accepted name under a folder never leaves that folder.
 */
export function skillFileIssues(names: readonly string[]) {
  const files = new Set(["skill.md"])
  const folders = new Set<string>()
  return names.flatMap((name, index) => {
    const lower = name.toLowerCase()
    const segments = lower.split("/")
    const parents = segments.slice(0, -1).map((_, depth) => segments.slice(0, depth + 1).join("/"))
    const invalid = skillPathError(name)
    const message =
      invalid ??
      (files.has(lower)
        ? "Use each file name once"
        : folders.has(lower) || parents.some((parent) => files.has(parent))
          ? "A name cannot be both a file and a folder"
          : undefined)
    if (!invalid) {
      files.add(lower)
      parents.forEach((parent) => folders.add(parent))
    }
    return message ? [{ index, message }] : []
  })
}

function skillPathError(name: string) {
  if (name.toLowerCase() === "skill.md") return "SKILL.md itself is reserved"
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return "A file name cannot hold control characters"
  if (name.includes("\\")) return "Separate folders with /, not \\"
  if (name.startsWith("/") || /^[a-z]:/i.test(name)) return "Use a path relative to the skill folder"
  if (name.split("/").some((segment) => segment === "" || segment === "." || segment === ".."))
    return "A path cannot have empty, . or .. parts"
}

function checkSkillFiles(files: SkillFile[], ctx: z.RefinementCtx) {
  for (const issue of skillFileIssues(files.map((file) => file.name)))
    ctx.addIssue({ code: "custom", path: [issue.index, "name"], message: issue.message })
}

const SkillFiles = z.array(SkillFile).superRefine(checkSkillFiles)

/** Optional Agent Skills frontmatter keys outside the Yellow Duck mapping, accepted and dropped on parse. */
const FrontmatterExtras = {
  license: z.unknown().optional(),
  compatibility: z.unknown().optional(),
  "allowed-tools": z.unknown().optional(),
}

function withoutFrontmatterExtras<T extends { license?: unknown; compatibility?: unknown; "allowed-tools"?: unknown }>(
  value: T,
) {
  const { license: _license, compatibility: _compatibility, "allowed-tools": _allowedTools, ...rest } = value
  return rest
}

/**
 * Frontmatter `metadata` is a map of strings, as Agent Skills defines it. Keys outside the mapping are accepted and
 * dropped, since the registry has no place to store them.
 */
function metadata<T extends z.ZodType<string>>(id: T) {
  return z
    .object({
      version: VersionString.optional(),
      category: Registry.Category,
      "xone-id": id.optional(),
    })
    .catchall(z.string())
    .transform(({ version, category, "xone-id": itemID }) => ({
      ...(version === undefined ? {} : { version }),
      category,
      ...(itemID === undefined ? {} : { "xone-id": itemID }),
    }))
    .prefault({})
}

/**
 * A skill folder with `SKILL.md` at its root and attached files beside it or in folders under it. `license` and
 * `compatibility` are kept when they are text; other standard Agent Skills frontmatter keys outside this mapping are
 * ignored rather than stored; any other unknown key is refused.
 */
export const Skill = z
  .strictObject({
    name: Name,
    description: z.string().min(1, "Describe the skill"),
    metadata: metadata(Id.Skill),
    /** Markdown after the closing frontmatter `---`, preserved byte-for-byte. */
    body: z.string().default(""),
    files: SkillFiles,
    ...FrontmatterExtras,
  })
  .transform((value) => ({ ...withoutFrontmatterExtras(value), ...Registry.skillTerms(value) }))
export type Skill = z.output<typeof Skill>

/**
 * A prompt is one Markdown file with the same frontmatter mapping as `SKILL.md`; its body is non-empty and it has
 * no attached files. Standard Agent Skills frontmatter keys outside the mapping are ignored rather than stored;
 * any other unknown key is refused.
 */
export const Prompt = z
  .strictObject({
    name: Name,
    description: z.string().min(1, "Describe the prompt"),
    metadata: metadata(Id.Prompt),
    body: z.string().min(1, "A prompt needs a body"),
    ...FrontmatterExtras,
  })
  .transform(withoutFrontmatterExtras)
export type Prompt = z.output<typeof Prompt>

/** A permission policy manifest, YAML with `apiVersion: xone.dev/policy/v1`. Every object is strict. */
export const Policy = z.strictObject({
  apiVersion: z.literal(POLICY_API_VERSION),
  name: Name,
  description: z.string().default(""),
  category: Registry.Category,
  /** Exported published version; omitted for a draft, ignored on import. */
  version: PositiveVersion.optional(),
  /** Export provenance only; never an import key. */
  "xone-id": Id.Policy.optional(),
  rules: Permission.Ruleset,
  /** Tools whose `always` reply is never saved as a standing approval. */
  noRemember: z.array(z.string().min(1)).default([]),
})
export type Policy = z.infer<typeof Policy>

/**
 * An agent manifest reference is written by name plus exactly one selector, `label` or `version` (a bare-ID export
 * becomes `label: production`). Names resolve in the target install at import time.
 */
export const PromptRef = z.union([
  z.strictObject({ prompt: Name, label: Label }),
  z.strictObject({ prompt: Name, version: PositiveVersion }),
])
export type PromptRef = z.infer<typeof PromptRef>

export const SkillRef = z.union([
  z.strictObject({ skill: Name, label: Label }),
  z.strictObject({ skill: Name, version: PositiveVersion }),
])
export type SkillRef = z.infer<typeof SkillRef>

export const PolicyRef = z.union([
  z.strictObject({ policy: Name, label: Label }),
  z.strictObject({ policy: Name, version: PositiveVersion }),
])
export type PolicyRef = z.infer<typeof PolicyRef>

export const AgentRef = z.union([
  z.strictObject({ agent: AgentSpec.Name, label: Label }),
  z.strictObject({ agent: AgentSpec.Name, version: PositiveVersion }),
])
export type AgentRef = z.infer<typeof AgentRef>

/**
 * A toolbox referenced by its name with a semver, range or channel selector, matching `ToolboxRef` except for the
 * name and the version form. Letting the schema reject anything else refuses legacy `McpRef`s too.
 */
export const ToolboxRef = z.strictObject({
  toolbox: Name,
  version: Toolbox.VersionRange,
  tools: z.array(z.string().min(1)).optional(),
  discover: z.boolean().optional(),
  auth: z.record(Toolbox.AuthSchemeID, AgentSpec.AuthMode).optional(),
})
export type ToolboxRef = z.infer<typeof ToolboxRef>

/** One resolved reference in an agent export's optional lock: the matched item, selector, version and hash. */
const lockFields = {
  /** Present only when the reference resolved through a label. */
  label: Label.optional(),
  version: PositiveVersion,
  hash: Hash,
}
export const LockEntry = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["skill", "prompt", "policy"]), name: Name, ...lockFields }),
  z.strictObject({ kind: z.literal("agent"), name: AgentSpec.Name, ...lockFields }),
])
export type LockEntry = z.infer<typeof LockEntry>

const Lock = z
  .array(LockEntry)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>()
    entries.forEach((entry, index) => {
      const key = `${entry.kind}:${entry.name.toLowerCase()}`
      if (seen.has(key)) ctx.addIssue({ code: "custom", path: [index], message: "List each locked reference once" })
      seen.add(key)
    })
  })
  .optional()

/** Strict copy of the stored memory shape so agent manifests refuse unknown nested keys. */
const AgentMemory = z.strictObject({
  scope: Memory.Scope.default("user_agent"),
  readOnly: z.boolean().optional(),
  shared: z.strictObject({ access: Memory.SharedAccess.default("none") }).optional(),
  recall: z
    .strictObject({
      budgetChars: z.number().int().positive().max(100_000).optional(),
      mode: Memory.RecallMode.default("relevant"),
    })
    .optional(),
  extraction: z
    .strictObject({
      enabled: z.boolean().default(false),
      topics: z
        .array(
          z.strictObject({
            label: z.string().trim().min(1).max(100),
            instructions: z.string().trim().min(1).max(2000),
            kind: Memory.Kind.default("fact"),
            examples: z.array(z.string().trim().min(1).max(500)).max(10).optional(),
          }),
        )
        .max(20)
        .default([]),
      consolidate: z.boolean().default(true),
      procedural: Memory.ProceduralTarget.default("personal"),
      proceduralThreshold: z.number().int().positive().max(20).default(2),
    })
    .optional(),
})

const AgentLimits = z.strictObject({
  maxSteps: z.number().int().positive().optional(),
  maxDelegations: z.number().int().positive().optional(),
  budget: z
    .strictObject({
      maxTokens: z.number().int().positive().optional(),
      maxCost: z.number().positive().optional(),
    })
    .optional(),
})

/** An agent manifest, YAML with `apiVersion: xone.dev/agent/v1`. Every object is strict. */
export const AgentInfo = z.strictObject({
  apiVersion: z.literal(AGENT_API_VERSION),
  name: AgentSpec.Name,
  description: z.string().default(""),
  category: Registry.Category,
  /** Exported published version; omitted for a draft, ignored on import. */
  version: PositiveVersion.optional(),
  /** Export provenance only; never an import key. */
  "xone-id": Id.Agent.optional(),
  mode: Agent.Mode.default("primary"),
  /** Studio-managed provider name; unset uses the platform default model. */
  provider: z.string().trim().min(1, "Use a model provider name").max(100).optional(),
  model: z.string().trim().min(1, "Use a model name").max(200).optional(),
  effort: Provider.Effort.optional(),
  thinkingBudget: z.number().int().min(1024).optional(),
  maxOutputTokens: z.number().int().positive().optional(),
  prompt: z.string().default(""),
  prompts: z.array(PromptRef).default([]),
  skills: z.array(SkillRef).default([]),
  policies: z.array(PolicyRef).default([]),
  subagents: z.array(AgentRef).default([]),
  tools: z.array(ToolboxRef).default([]),
  permission: Permission.Ruleset.default({}),
  memory: AgentMemory.default({ scope: "user_agent" }),
  limits: AgentLimits.default({}),
  /** Declared input and output contracts, as stored on the agent; omitted when the agent declares none. */
  io: AgentSpec.IO.optional(),
  /** Optional resolved pins for reproducible export; never stored in the draft. */
  lock: Lock,
})
export type AgentInfo = z.infer<typeof AgentInfo>

/** Alias for callers that name the document rather than its role. */
export const AgentManifest = AgentInfo
export type AgentManifest = AgentInfo

/** Alias so the policy, skill and prompt schemas read uniformly with `AgentManifest`. */
export const PolicyManifest = Policy
export type PolicyManifest = Policy
export const SkillManifest = Skill
export type SkillManifest = Skill
export const PromptManifest = Prompt
export type PromptManifest = Prompt

/** Any registry manifest a route may carry. */
export const RegistryManifest = z.union([Policy, Skill, Prompt])
export type RegistryManifest = z.infer<typeof RegistryManifest>

/** Query for exporting one registry item; omitted `version` exports the current draft. */
export const RegistryExportQuery = z.object({
  version: z.coerce.number().int().positive().optional(),
})
export type RegistryExportQuery = z.infer<typeof RegistryExportQuery>

/** Query for exporting one agent; `lock=true` includes resolved pins. */
export const AgentExportQuery = z.object({
  version: z.coerce.number().int().positive().optional(),
  lock: z.enum(["true", "false"]).optional(),
})
export type AgentExportQuery = z.infer<typeof AgentExportQuery>

function strippedSkill(manifest: Skill): Skill {
  const { version: _version, "xone-id": _id, ...metadata } = manifest.metadata
  return { ...manifest, metadata }
}

function strippedPrompt(manifest: Prompt): Prompt {
  const { version: _version, "xone-id": _id, ...metadata } = manifest.metadata
  return { ...manifest, metadata }
}

function strippedPolicy(manifest: Policy) {
  const { version: _version, "xone-id": _id, ...rest } = manifest
  return rest
}

function strippedAgent(manifest: AgentInfo) {
  const { version: _version, "xone-id": _id, ...rest } = manifest
  return rest
}

/**
 * Import a skill, prompt or policy manifest as a draft. `kind` selects how the manifest maps; `itemID` overrides the
 * case-insensitive name lookup, and `expectedDraftRevision` guards the write. Import never publishes.
 */
export const RegistryImportInput = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("skill"),
    manifest: Skill.transform(strippedSkill),
    itemID: Id.Skill.optional(),
    expectedDraftRevision: PositiveVersion.optional(),
  }),
  z.strictObject({
    kind: z.literal("prompt"),
    manifest: Prompt.transform(strippedPrompt),
    itemID: Id.Prompt.optional(),
    expectedDraftRevision: PositiveVersion.optional(),
  }),
  z.strictObject({
    kind: z.literal("policy"),
    manifest: Policy.transform(strippedPolicy),
    itemID: Id.Policy.optional(),
    expectedDraftRevision: PositiveVersion.optional(),
  }),
])
export type RegistryImportInput = z.output<typeof RegistryImportInput>

/**
 * Import an agent manifest as a draft. `agentID` overrides the case-insensitive name lookup, `expectedDraftRevision`
 * guards the write, and `locked=true` requires each reference to match its lock entry. Import never publishes.
 */
export const AgentImportInput = z
  .strictObject({
    manifest: AgentInfo,
    agentID: Id.Agent.optional(),
    expectedDraftRevision: PositiveVersion.optional(),
    locked: z.boolean().default(false),
    ownerID: Id.User.optional(),
    backupOwnerID: Id.User.nullable().optional(),
    purpose: z.string().trim().max(500).optional(),
  })
  .transform((input) => ({ ...input, manifest: strippedAgent(input.manifest) }))
export type AgentImportInput = z.output<typeof AgentImportInput>
