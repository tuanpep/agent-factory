export * as Settings from "./settings"

import { z } from "zod"

import { Memory } from "./memory"

import { Auth } from "./auth"
import { Evaluation } from "./evaluation"
import { Guardrail } from "./guardrail"
import { Id } from "./id"
import { ModelChoice } from "./model-choice"
import { Permission } from "./permission"
import { ProviderSwitch } from "./provider-switch"
import { Secret } from "./secret"
import { Webhook } from "./webhook"

const loopbackHost = (hostname: string) => hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]"

/** One sign-in provider. `clientSecretRef` names an admin-owned encrypted secret; the value is never stored here. */
export const SsoProvider = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Use a provider id such as okta"),
    name: z.string().trim().min(1),
    /** `oidc` uses issuer discovery. `github` uses GitHub OAuth; GitHub does not issue ID tokens. */
    kind: z.enum(["oidc", "github"]).default("oidc"),
    issuer: z
      .string()
      .url()
      .refine((value) => /^https?:\/\//.test(value), "Use an http(s) issuer URL"),
    clientID: z.string().min(1),
    clientSecretRef: Secret.Name,
    /** The admin whose secret `clientSecretRef` reads. The server sets it when an admin saves the reference. */
    clientSecretOwner: Id.User.optional(),
    allowedEmailDomains: z.array(z.string().trim().min(1)).default([]),
    defaultRole: Auth.Role.default("contributor"),
    autoProvision: z.boolean().default(false),
  })
  .superRefine((provider, ctx) => {
    if (provider.kind !== "github") return
    const issuer = new URL(provider.issuer)
    const github = issuer.protocol === "https:" && issuer.hostname === "github.com"
    const local = issuer.protocol === "http:" && loopbackHost(issuer.hostname)
    if (!github && !local)
      ctx.addIssue({
        code: "custom",
        path: ["issuer"],
        message: "Use https://github.com or a local test issuer",
      })
  })
export type SsoProvider = z.infer<typeof SsoProvider>

/**
 * While off, every write of a shared agent asks. While on, a new shared agent starts on probation, and an approver may
 * let one reversible action of a proven agent run unasked.
 */
export const EarnedAutonomy = z.object({
  enabled: z.boolean().default(false),
  /** Approved calls of an action before it may stop asking. */
  minApprovals: z.number().int().positive().default(20),
  /** Completed runs before an agent leaves probation. */
  minRuns: z.number().int().positive().default(20),
  /** Reversals tolerated in the window; one more takes the right back. */
  maxReversals: z.number().int().nonnegative().default(0),
  windowDays: z.number().int().positive().default(90),
})
export type EarnedAutonomy = z.infer<typeof EarnedAutonomy>

/** Optional US-dollar cost ceilings for one day and/or calendar month. */
export const Quota = z.object({
  daily: z.number().nonnegative().optional(),
  monthly: z.number().nonnegative().optional(),
})
export type Quota = z.infer<typeof Quota>

/**
 * US-dollar spending limits, checked at run start and between steps. `user` and `agent` are the defaults for every
 * person and agent; `users`, `agents` and `teams` set a limit for one of them. Every limit that applies to a run holds,
 * so the strictest one stops it. See `Spend`.
 */
export const Quotas = z
  .object({
    user: Quota.prefault({}),
    agent: Quota.prefault({}),
    company: Quota.optional(),
    teams: z.record(Id.Team, Quota).optional(),
    users: z.record(Id.User, Quota).optional(),
    agents: z.record(z.string().min(1), Quota).optional(),
    /** What saved agent tests may spend in all. Apart from every other limit: tests count towards nothing else. */
    tests: Quota.optional(),
    /** The team that pays for a person on several. Otherwise the oldest of their teams pays. */
    payingTeams: z.record(Id.User, Id.Team).optional(),
    /** The share of a limit at which the owner and admins are warned. Defaults to 80. */
    warnPercent: z.number().int().min(1).max(100).optional(),
  })
  .prefault({})
export type Quotas = z.infer<typeof Quotas>

/**
 * The most runs one server process works on at once. A new run over a limit is refused (`429 rate_limited`), and a
 * channel message waits. Delegated runs share their parent's place, and a run resumed after a restart is never refused
 * but does take a place. Unset: no limit.
 */
export const RunLimits = z.object({
  /** Runs of one user. */
  perUser: z.number().int().positive().optional(),
  /** Runs of everyone together. */
  total: z.number().int().positive().optional(),
})
export type RunLimits = z.infer<typeof RunLimits>

/** A host name as a URL spells it: no scheme, port, path or wildcard. */
const ClientHost = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => {
    const url = `https://${value}`
    return !value.includes("*") && URL.canParse(url) && new URL(url).hostname === value
  }, "Use an exact host name, such as app.example.com")

/** Persisted platform behavior settings, managed through the admin settings API. Secrets are never stored here. */
/** The endpoint of an optional service the platform calls. */
const ServiceUrl = z
  .string()
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) && !url.username && !url.password
  }, "Use an http(s) URL without credentials")

/** A host as a URL spells it, with the port when it is not the scheme's default. */
const ServiceHost = z
  .string()
  .trim()
  .toLowerCase()
  .refine((value) => {
    const url = `https://${value}`
    return !value.includes("*") && URL.canParse(url) && new URL(url).host === value
  }, "Use an exact host name, such as api.example.com or models.internal:8080")

/**
 * A service that receives company data, identified by host: where the administrator says it processes the data, who
 * runs it and whether it is approved. The platform can enforce the statement, not prove it.
 */
export const ProcessingService = z
  .object({
    host: ServiceHost,
    /** Unset: location not stated. */
    location: z.string().trim().min(1).max(100).optional(),
    operator: z.string().trim().min(1).max(100).optional(),
    approved: z.boolean().default(false),
  })
  .refine((service) => !service.approved || service.location !== undefined, {
    path: ["location"],
    message: "State the location before approving the service",
  })
export type ProcessingService = z.infer<typeof ProcessingService>

export const Info = z.object({
  /** The company directory's SCIM sync. A dry run lists what it would change and changes nothing. */
  scim: z
    .object({
      dryRun: z.boolean().default(true),
      /** Whether the directory may give the admin role, to a person or through a group, and adopt admin accounts. */
      allowAdmin: z.boolean().default(false),
    })
    .prefault({}),
  /** Step limit for agents that do not set their own. */
  maxSteps: z.number().int().positive().default(10),
  /** Hard ceiling for any agent's step limit; compile clamps larger values with a warning. */
  maxStepsCeiling: z.number().int().positive().default(100),
  /** The agent that takes tasks when a request names none. The first primary agent when unset. */
  defaultAgent: z.string().min(1).optional(),
  /** Agent IDs the directory shows first. An admin sets them. */
  directoryFeatured: z.array(Id.Agent).default([]),
  /** The most tokens of one model reply, reasoning included, for agents that set no output limit. */
  maxTokens: z.number().int().positive().default(8192),
  /** Hard ceiling for any agent's run token budget; compile clamps larger values with a warning. */
  maxTokensCeiling: z.number().int().positive().default(1_000_000),
  /**
   * Summarize older steps once the estimated prompt size passes `triggerTokens`. Keeps `keepRecent` messages. Unset,
   * the trigger follows the model's recorded context window, or is 24000 when none is recorded. `model` is the
   * admin-chosen model that writes those summaries; unset uses the agent's own model and does not prepare early.
   */
  compaction: z
    .object({
      triggerTokens: z.number().int().positive().optional(),
      keepRecent: z.number().int().positive().default(8),
      model: ModelChoice.Fallback.optional(),
    })
    .prefault({}),
  /** Tool output longer than this is cut in the middle before the model sees it. */
  toolOutputMaxChars: z.number().int().positive().default(16000),
  /** Identical tool-call steps in a row before a nudge; twice this ends the run as `looped`. */
  repeatLimit: z.number().int().positive().default(3),
  /** Retries for rate-limit, network and provider errors, with jittered exponential backoff. */
  retry: z
    .object({
      attempts: z.number().int().nonnegative().default(4),
      baseMs: z.number().int().positive().default(1000),
      maxMs: z.number().int().positive().default(30000),
    })
    .prefault({}),
  /**
   * Optional operator-mounted read-only source folder, relative to the server working directory. File tools read
   * local inputs from it; generated files stay per session in the artifact store and never write here.
   */
  workspace: z.string().default("workspace"),
  /** Save generated files to private object storage. Off still allows reading existing artifacts. */
  artifactWrites: z.boolean().default(false),
  /** Optional age cap in days for stored artifacts and session files; unset keeps them indefinitely. */
  artifactRetentionDays: z.number().int().positive().optional(),
  /**
   * Platform permission rules layered over every agent. Empty means fail closed by tool effect: `read` tools allow,
   * `idempotent` and `unsafe` tools ask. Explicit rules override those defaults and cap agent rules.
   */
  permission: Permission.Ruleset.default({}),
  /**
   * Guardrails applied to every run in this order, before any agent's own guardrails. Agents cannot remove them.
   */
  guardrails: z.array(Id.Guardrail).default([]),
  /** Models agents' routing rules may select, by ID. */
  modelProfiles: z
    .array(ModelChoice.Profile)
    .max(50)
    .default([])
    .refine(
      (profiles) => new Set(profiles.map((profile) => profile.id)).size === profiles.length,
      "IDs must be unique",
    ),
  /** Approved provider pairs, their evidence threshold and the data destinations. Unset: no agent may enable it. */
  providerSwitch: ProviderSwitch.Platform.optional(),
  /**
   * MCP servers may fill `${env:NAME}` in header values from the server's environment, but only for the names
   * listed here. Empty: none. Never list a name that holds a secret an item's author should not see used.
   */
  registry: z
    .object({
      allowEnv: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/)).default([]),
      /** Publishing a version also moves `production` to it, matching the pre-versioning behavior. */
      autoPromote: z.boolean().default(true).optional(),
    })
    .prefault({}),
  /** Operator-managed outbound destination approvals, separate from any author or agent allowlist. */
  egress: z
    .object({
      approvedInternalHosts: z.array(z.string().trim().min(1)).default([]),
    })
    .prefault({}),
  /**
   * Admin-configured outbound webhook targets. Targets carry a secret reference, never a secret value; payloads
   * are signed with the resolved secret and report publish and label-move facts for registry items and agents.
   * An array is accepted as shorthand for `{ targets: [...] }`.
   */
  webhooks: z.preprocess((value) => (Array.isArray(value) ? { targets: value } : value), Webhook.Config),
  /**
   * Where audit records are pushed as they arrive, signed with an admin-owned secret. Absent: nothing is sent.
   */
  auditPush: z.object({ url: z.url({ protocol: /^https?$/ }), secretName: Secret.Name }).optional(),
  /**
   * Serving stored agents as MCP tools at `/api/mcp`. A new install saves `enabled: false`. The default stays `true`
   * because it is what an existing install that never saved the setting parses as.
   */
  mcpServer: z
    .object({
      enabled: z.boolean().default(true),
      /** Signing an app in to the endpoint as a person. Off until an admin turns it on. */
      signIn: z
        .object({
          enabled: z.boolean().default(false),
          /** `listed` accepts metadata documents from `allowedHosts` only. Admin-added clients are always accepted. */
          clients: z.enum(["listed", "any"]).default("listed"),
          /** Exact host names of client metadata documents. */
          allowedHosts: z.array(ClientHost).default([]),
        })
        .prefault({}),
    })
    .prefault({}),
  /** Serving published agents over the A2A protocol at `/api/a2a/:agentID`. Off until an admin turns it on. */
  a2aServer: z
    .object({
      enabled: z.boolean().default(false),
    })
    .prefault({}),
  /**
   * The OTLP exporter the server enables from its environment. It always sends run metadata: agent, model, tool
   * names, token counts, status and scores.
   */
  telemetry: z
    .object({
      /**
       * Also send content: the task, model answers, tool arguments and results, error and status messages, and
       * evaluation explanations. Off by default.
       */
      exportContent: z.boolean().default(false),
    })
    .prefault({}),
  /** Runs whose process died, found by an expired lease. */
  recovery: z
    .object({
      /** Continue them from their last checkpoint. Off: close them as `interrupted`. */
      resume: z.boolean().default(true),
      /** A run is closed as `interrupted` once it has been resumed this many times: it may be what crashes the process. */
      maxResumes: z.number().int().nonnegative().default(3),
      /** A process that has not renewed its lease for this long is dead, and its runs are orphans. */
      leaseSeconds: z.number().int().positive().default(30),
    })
    .prefault({}),
  /** Knowledge base search behavior. Embeddings are optional; unset keeps keyword search only. */
  knowledge: z
    .object({
      /** Provider and embedding model used for hybrid search over knowledge chunks. */
      embedding: z
        .object({
          provider: Id.Provider,
          model: z.string().trim().min(1).max(200),
        })
        .optional(),
      /**
       * Index each passage with its document name and the headings above it, for both keyword and vector search.
       * A change applies to new uploads; reindex a base to apply it to the documents it holds.
       */
      context: z.boolean().default(true),
      /**
       * A reranking model that reorders the best passages of a hybrid search; unset (the default) keeps the search
       * order. The query and those passages are sent to it. Search keeps its own order when it fails or is slow.
       */
      reranker: z
        .object({
          /** Full endpoint that takes the Cohere and Jina `/rerank` request. An internal host needs egress approval. */
          url: ServiceUrl,
          model: z.string().trim().min(1).max(200).optional(),
          /** Names an admin-owned encrypted secret holding the API key; the value is never stored here. */
          apiKeyRef: Secret.Name.optional(),
          timeoutMs: z.number().int().min(100).max(10_000).default(2000),
          /** How many passages the search hands to the reranker. */
          candidates: z.number().int().min(2).max(50).default(20),
        })
        .optional(),
      /**
       * A docling-serve service that reads scanned PDFs and keeps PDF tables as tables; unset (the default) leaves
       * scanned PDFs refused and tables as plain text. Uploaded PDFs are sent to it, in the background.
       */
      ocr: z
        .object({
          /** Full convert endpoint, ending in `/v1/convert/source`. An internal host needs egress approval. */
          url: ServiceUrl,
          /** Names an admin-owned encrypted secret holding the API key; the value is never stored here. */
          apiKeyRef: Secret.Name.optional(),
          /** docling-serve itself stops waiting after `DOCLING_SERVE_MAX_SYNC_WAIT` seconds, 120 unless raised. */
          timeoutMs: z.number().int().min(1000).max(600_000).default(120_000),
        })
        .optional(),
    })
    .prefault({}),
  /** How long a run waits for a person before an `ask` counts as rejected. */
  permissionTimeoutSeconds: z.number().int().positive().default(600),
  /**
   * What an unattended run (cron, webhook or agent API key) does when a tool asks for approval or a question.
   * `reject` answers immediately with feedback for the model; `wait` waits for a reply or the permission timeout.
   * A background request of an agent with an owner waits for `waitSeconds` even when `onAsk` is `reject`.
   */
  unattended: z
    .object({
      onAsk: z.enum(["reject", "wait"]).default("reject"),
      /**
       * How long a background request of an agent with an owner waits for a person. Defaults to 24 hours.
       * Interactive asks still use `permissionTimeoutSeconds`.
       */
      waitSeconds: z.number().int().positive().default(86_400),
    })
    .prefault({}),
  /** Optional daily/monthly spending limits, in US dollars. */
  quotas: Quotas,
  runLimits: RunLimits.prefault({}),
  /** Live scoring behavior. `budget` limits model-judge scorer cost per UTC day, in US dollars. */
  scoring: z
    .object({
      budget: z.number().nonnegative().default(1),
      /** Opt-in sampled scoring of delivered runs. None by default. */
      sampling: z
        .array(Evaluation.Policy)
        .max(50)
        .refine(
          (policies) => new Set(policies.map((policy) => policy.id)).size === policies.length,
          "IDs must be unique",
        )
        .optional(),
    })
    .prefault({}),
  /** Background memory extraction defaults and per-namespace maintenance limits. */
  memory: z
    .object({
      /** Model name used for extraction instead of the finished agent's model. */
      extractionModel: z.string().trim().min(1).max(200).optional(),
      /**
       * Provider and embedding model for hybrid recall over memory; unset keeps recall lexical. A bare model name, as
       * once reserved here, names no provider and reads as unset.
       */
      embedding: z.preprocess(
        (value) => (typeof value === "string" ? undefined : value),
        z
          .object({
            provider: Id.Provider,
            model: z.string().trim().min(1).max(200),
          })
          .optional(),
      ),
      /** Days after which extracted memories are invalidated; unset keeps them until removed. */
      retentionDays: z.number().int().positive().optional(),
      /** Maximum active entries kept in one namespace; older extras are invalidated. */
      maxEntriesPerNamespace: z.number().int().positive().optional(),
      /** Allowlisted preference keys with their value type and retention; empty allows any preference. */
      preferenceKeys: z
        .array(Memory.PreferenceKey)
        .max(100)
        .default([])
        .refine(
          (keys) => new Set(keys.map((entry) => entry.key)).size === keys.length,
          "Preference keys must be unique",
        ),
    })
    .prefault({}),
  /** Single sign-on providers (OIDC or GitHub). Provider ids must be unique for route lookups. */
  sso: z
    .object({
      providers: z.array(SsoProvider).default([]),
    })
    .prefault({}),
  /**
   * MFA enrollment requirement. Accounts without MFA may sign in during `graceDays` after creation; once the grace
   * period ends, their next sign-in can only enroll an MFA factor (or sign out) until enrollment is confirmed.
   */
  mfa: z
    .object({
      requireForAdmins: z.boolean().default(false),
      requireForEveryone: z.boolean().default(false),
      graceDays: z.number().int().nonnegative().default(7),
    })
    .prefault({}),
  /** Failed sign-in, password-reset and invite-acceptance attempts, counted per normalized email and per IP. */
  rateLimit: z
    .object({
      email: z
        .object({
          maxFailures: z.number().int().positive().default(5),
          windowSeconds: z
            .number()
            .int()
            .positive()
            .default(10 * 60),
          blockSeconds: z
            .number()
            .int()
            .positive()
            .default(10 * 60),
        })
        .prefault({}),
      ip: z
        .object({
          maxFailures: z.number().int().positive().default(20),
          windowSeconds: z
            .number()
            .int()
            .positive()
            .default(10 * 60),
          blockSeconds: z
            .number()
            .int()
            .positive()
            .default(10 * 60),
        })
        .prefault({}),
    })
    .prefault({}),
  /**
   * Workspace isolation. Off (the default) keeps a single-workspace install behaving as it did before workspaces.
   * A second workspace may be created only while this is on.
   */
  workspaces: z
    .object({
      enforce: z.boolean().default(false),
    })
    .prefault({}),
  /**
   * Who may make personal agents, submit them for sharing and schedule them: the members of these teams. Empty, the
   * default, switches personal agents off.
   */
  personalAgents: z
    .object({
      teams: z.array(Id.Team).default([]),
      /** Saved personal agents one person may have. */
      maxPerPerson: z.number().int().min(1).max(500).default(10),
      /** An agent nobody ran or edited for this long is removed, after a warning in the owner's inbox. */
      unusedDays: z.number().int().min(1).max(3650).default(90),
      /** How long the warning stands before removal. */
      warningDays: z.number().int().min(1).max(365).default(14),
    })
    .prefault({}),
  /**
   * Observe records what later governance steps would refuse; enforce applies those refusals. Existing installs parse
   * as observe. A new install with no saved settings and no agents starts in enforce.
   */
  governance: z
    .object({
      mode: z.enum(["observe", "enforce"]).default("observe"),
      /** Days an agent may stay without an active owner before the platform names one. Absent means 14. */
      ownerDeadlineDays: z.number().int().min(0).max(365).optional(),
      /** Earned autonomy. Absent means off. */
      autonomy: EarnedAutonomy.optional(),
    })
    .prefault({}),
  /**
   * Processing locations. Observe records calls to services that are not approved; enforce refuses them. Every install
   * starts in observe, so an upgrade changes nothing.
   */
  processing: z
    .object({
      mode: z.enum(["observe", "enforce"]).default("observe"),
      services: z
        .array(ProcessingService)
        .max(500)
        .default([])
        .refine((list) => new Set(list.map((entry) => entry.host)).size === list.length, "List each host once"),
    })
    .prefault({}),
  /**
   * The platform's sensitive data policy at input, tool results, output, memory and uploads. Observe records what was
   * found; enforce redacts or blocks it. Matched values are never recorded.
   */
  sensitiveData: z
    .object({
      mode: z.enum(["observe", "enforce"]).default("observe"),
      action: z.enum(["redact", "block"]).default("redact"),
      types: z
        .array(Guardrail.PiiType)
        .min(1)
        .default([...Guardrail.PiiType.options]),
    })
    .prefault({}),
  /** Browser and bearer session lifetimes. Idle slides forward on use; absolute caps total age. */
  session: z
    .object({
      idleTimeoutSeconds: z
        .number()
        .int()
        .positive()
        .default(24 * 60 * 60),
      absoluteTimeoutSeconds: z
        .number()
        .int()
        .positive()
        .default(7 * 24 * 60 * 60),
    })
    .prefault({}),
})
export type Info = z.infer<typeof Info>

/** The stored platform settings with the optimistic revision used by updates. */
export const Detail = Info.extend({ revision: z.number().int().nonnegative() })
export type Detail = z.infer<typeof Detail>

/** Replace the platform settings only while they are still at the revision the editor read. */
export const UpdateInput = Info.extend({ revision: z.number().int().nonnegative() })
export type UpdateInput = z.infer<typeof UpdateInput>
