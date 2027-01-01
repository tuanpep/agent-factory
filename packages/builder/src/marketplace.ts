export * as MarketplaceCatalog from "./marketplace"

import { Marketplace } from "@xone/contracts/marketplace"
import { Toolbox } from "@xone/contracts/toolbox"
import type { Auth } from "@xone/contracts/auth"

import type { Builder } from "./builder"
import { zodErrors } from "./domains/shared"
import type { Toolboxes } from "./toolboxes"

/** Everything adding from the marketplace needs: toolboxes are saved through their own module. */
export interface Input {
  toolboxes: Pick<
    Awaited<ReturnType<typeof Toolboxes.create>>,
    "toolboxHeads" | "canReadHead" | "detailOf" | "saveToolbox"
  >
  /** The Builder's write queue. */
  serialize: <T>(task: () => Promise<T>) => Promise<T>
  /** False when an existing toolbox of the same name belongs to another workspace. */
  reusable?: (toolboxID: string, actor: Auth.Actor) => boolean
}

export function create(deps: Input) {
  const { serialize } = deps
  const { toolboxHeads, canReadHead, detailOf, saveToolbox } = deps.toolboxes
  const marketplace: Builder.Info["marketplace"] = {
    list: () => list(),
    get: (id) => get(id),
    add: (id, actor) => serialize(() => addMarketplace(id, actor)),
    custom: (input, actor) => serialize(() => createCustomConnection(input, actor)),
  }

  async function addMarketplace(id: string, actor: Auth.Actor): Promise<Builder.SavedMarketplace | undefined> {
    const spec = specOf(id)
    if (!spec) return undefined
    const existing = [...toolboxHeads.values()].find(
      (head) => !head.deletedAt && head.name.toLowerCase() === spec.name.toLowerCase(),
    )
    if (existing) {
      if (!canReadHead(existing, actor) || deps.reusable?.(existing.id, actor) === false)
        return { errors: [{ path: ["name"], message: `A toolbox named '${spec.name}' already exists` }] }
      return { created: false, detail: detailOf(existing) }
    }
    const saved = await saveToolbox(spec, undefined, actor)
    if ("detail" in saved) return { created: true, detail: saved.detail }
    return saved
  }

  async function createCustomConnection(
    rawInput: Marketplace.CustomInput,
    actor: Auth.Actor,
  ): Promise<Builder.SavedMarketplace> {
    const parsed = Marketplace.CustomInput.safeParse(rawInput)
    if (!parsed.success) return { errors: zodErrors(parsed.error.issues) }
    const spec = customSpec(parsed.data)
    if ("errors" in spec) return spec
    const saved = await saveToolbox(spec, undefined, actor)
    if ("detail" in saved) return { created: true, detail: saved.detail }
    return saved
  }

  return { marketplace }
}

const GITHUB: Marketplace.Entry = Marketplace.Entry.parse({
  id: "github",
  name: "github",
  title: "GitHub",
  description: "Read the signed-in GitHub user and their repositories with a personal access token.",
  category: "developer",
  sourceKind: "api",
  hosts: ["api.github.com"],
  auth: [
    {
      id: "github_token",
      type: "bearer",
      hosts: ["api.github.com"],
      scheme: "https",
    },
  ],
})

const ENTRIES: Marketplace.Entry[] = [GITHUB]

const SPECS: Record<string, Toolbox.Input> = {
  github: Toolbox.Input.parse({
    name: "github",
    prefix: "github",
    description: GITHUB.description,
    category: "developer",
    auth: GITHUB.auth,
    sources: [
      {
        type: "api",
        id: "github",
        name: "GitHub",
        baseUrl: "https://api.github.com",
        allowHosts: ["api.github.com"],
        operations: [
          {
            name: "get_user",
            description: "Get the signed-in GitHub user.",
            method: "GET",
            path: "/user",
            risk: "read",
          },
          {
            name: "list_repos",
            description: "List repositories owned by the signed-in GitHub user.",
            method: "GET",
            path: "/user/repos",
            parameters: {
              type: "object",
              additionalProperties: false,
              properties: { per_page: { type: "integer" } },
            },
            risk: "read",
          },
        ],
      },
    ],
  }),
}

export function list(): Marketplace.Entry[] {
  return ENTRIES
}

export function get(id: string): Marketplace.Entry | undefined {
  return ENTRIES.find((entry) => entry.id === id)
}

export function specOf(id: string): Toolbox.Input | undefined {
  return SPECS[id]
}

/** Turns a guided custom connection into a toolbox draft spec. */
export function customSpec(input: Marketplace.CustomInput): Toolbox.Input | { errors: Toolbox.FieldError[] } {
  if (input.kind === "mcp") {
    const parsed = Toolbox.Input.safeParse({
      name: input.name,
      prefix: input.prefix,
      description: input.description,
      category: "custom",
      sources: [
        {
          type: "mcp",
          id: "mcp",
          name: input.name,
          transport: { type: "http", url: input.url, headers: {} },
        },
      ],
    })
    return parsed.success ? parsed.data : { errors: parsed.error.issues.map(issue) }
  }

  const host = hostOf(input.baseUrl)
  if (!host) return { errors: [{ path: ["baseUrl"], message: "Enter a full http or https URL with a host" }] }
  const scheme = input.baseUrl.startsWith("http:") ? "http" : "https"
  const auth = authOf(input.auth, host, scheme)
  if ("errors" in auth) return auth
  const parsed = Toolbox.Input.safeParse({
    name: input.name,
    prefix: input.prefix,
    description: input.description,
    category: "custom",
    ...(auth.schemes.length ? { auth: auth.schemes } : {}),
    sources: [
      {
        type: "api",
        id: "api",
        name: input.name,
        baseUrl: input.baseUrl,
        allowHosts: [host],
        operations: [
          {
            name: input.operationName,
            description: input.operationDescription,
            method: input.method,
            path: input.path.startsWith("/") ? input.path : `/${input.path}`,
            risk: input.method === "GET" ? "read" : "write",
          },
        ],
      },
    ],
  })
  return parsed.success ? parsed.data : { errors: parsed.error.issues.map(issue) }
}

function authOf(
  auth: Marketplace.CustomAuth,
  host: string,
  scheme: "http" | "https",
): { schemes: Toolbox.AuthScheme[] } | { errors: Toolbox.FieldError[] } {
  if (auth.type === "none") return { schemes: [] }
  if (auth.type === "bearer") return { schemes: [{ id: "token", type: "bearer", hosts: [host], scheme }] }
  const parsed = Toolbox.AuthScheme.safeParse({
    id: "api_key",
    type: "apiKey",
    in: auth.in,
    name: auth.name,
    hosts: [host],
    scheme,
  })
  return parsed.success ? { schemes: [parsed.data] } : { errors: parsed.error.issues.map(issue) }
}

function hostOf(value: string): string | undefined {
  try {
    const host = new URL(value).hostname.replace(/^\[|\]$/g, "").toLowerCase()
    return host.length ? host : undefined
  } catch {
    return undefined
  }
}

function issue(issue: { path: PropertyKey[]; message: string }): Toolbox.FieldError {
  return { path: issue.path.map((part) => (typeof part === "number" ? part : String(part))), message: issue.message }
}
