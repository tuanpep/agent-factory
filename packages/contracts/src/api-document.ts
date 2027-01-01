export * as ApiDocument from "./api-document"

import { z } from "zod"

import { Agent } from "./agent"
import { AgentSpec } from "./agent-spec"
import { Api } from "./api"
import { Artifact } from "./artifact"
import { ErrorBody } from "./error"
import { Event } from "./event"
import { Run } from "./run"
import { Session } from "./session"
import { TokenUsage } from "./token-usage"
import { Wait } from "./wait"

/**
 * Writes the OpenAPI 3.1 document of the public routes: those marked `public` in the route table. It is the other
 * direction from `openapi.ts`, which describes importing someone else's document.
 */

/** The document's own semantic version. A breaking change (see docs/public-api.md) raises the major. */
export const VERSION = "1.0.0"

/** What a route entry may say about itself, besides what the server and client already read. */
export interface Route {
  method: string
  path: string
  query?: z.ZodType
  body?: z.ZodType
  response?: z.ZodType
  stream?: z.ZodType
  /** Part of the public API. Nothing else appears in the document. */
  public?: boolean
  summary?: string
  description?: string
  tag?: string
  /** Set when the route is retiring: the day it was marked, as `YYYY-MM-DD`. See docs/public-api.md. */
  deprecated?: { since: string }
  /** Success statuses. 200 when there is a response, 204 when there is none. */
  status?: number | readonly number[]
  /** Request headers the route reads. */
  headers?: Record<string, { description: string; required?: boolean }>
  /** Media type of a request body that is the file itself, not JSON. */
  requestType?: string
  /** Media type of a response that is the file itself, not JSON. */
  responseType?: string
}

/** Who may call a route. The app knows this from its policy; contracts do not. */
export interface Security {
  schemes: Record<string, Record<string, unknown>>
  /** Alternatives, any one of which is enough, each naming its required scopes. Empty when no credential is needed. */
  of(key: string): Record<string, string[]>[]
}

export interface Options {
  security: Security
  server?: string
  routes?: Record<string, Record<string, Route>>
}

type Schema = Record<string, unknown>

/** Shapes that several routes share. They become components under these names. */
const SHARED: [string, z.ZodType][] = [
  ["AgentSpec", AgentSpec.Info],
  ["AgentSummary", Agent.Summary],
  ["Artifact", Artifact.Info],
  ["ArtifactEntry", Artifact.Entry],
  ["Error", ErrorBody.Info],
  ["Run", Run.Info],
  ["RunEvent", Event.Streamed],
  ["Session", Session.Info],
  ["TokenUsage", TokenUsage.Info],
  ["Wait", Wait.Info],
]

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"]

/** The keys (`domain.name`) of the routes marked public, sorted. */
export function publicRoutes(routes: NonNullable<Options["routes"]> = Api.routes): [string, Route][] {
  return Object.entries(routes)
    .flatMap(([domain, group]) =>
      Object.entries(group).map(([name, route]): [string, Route] => [`${domain}.${name}`, route]),
    )
    .filter(([, route]) => route.public)
    .toSorted(([a], [b]) => compare(a, b))
}

/** Throws when a public route has no summary or uses a schema that JSON Schema cannot describe. */
export function create(options: Options) {
  const metadata = z.registry<{ id?: string }>()
  SHARED.forEach(([id, schema]) => metadata.add(schema, { id }))
  const components: Record<string, Schema> = {}

  /** Converts one schema, moving shared shapes to `components`. */
  function describe(schema: z.ZodType, io: "input" | "output", key: string): Schema {
    const converted = attempt(
      () =>
        z.toJSONSchema(schema, {
          io,
          metadata,
          unrepresentable: "throw",
          // Clients ignore unknown fields, so a response never promises there are none.
          override: ({ jsonSchema }) => {
            if (io === "output" && jsonSchema.additionalProperties === false) delete jsonSchema.additionalProperties
          },
        }) as Schema,
      key,
    )
    const { $schema: _, $defs = {}, ...root } = converted as Schema & { $defs?: Record<string, Schema> }
    // A shape a request sends may differ from the one a response returns: the request's copy gets its own name.
    const names = new Map(
      Object.entries($defs).map(([name, def]) => {
        const taken = components[name]
        const same = taken === undefined || JSON.stringify(taken) === JSON.stringify(relink(def, new Map()))
        return [name, same ? name : `${name}${io === "input" ? "Input" : "Output"}`]
      }),
    )
    Object.entries($defs).forEach(([name, def]) => {
      components[names.get(name)!] = relink(def, names) as Schema
    })
    return relink(root, names) as Schema
  }

  const paths: Record<string, Record<string, unknown>> = {}
  const tags = new Set<string>()
  const ordered = publicRoutes(options.routes).toSorted(
    ([, a], [, b]) => compare(a.path, b.path) || METHODS.indexOf(a.method) - METHODS.indexOf(b.method),
  )
  for (const [key, route] of ordered) {
    if (!route.summary) throw new Error(`Public route '${key}' needs a summary`)
    if (!route.tag) throw new Error(`Public route '${key}' needs a tag`)
    if (route.deprecated && !/^\d{4}-\d{2}-\d{2}$/.test(route.deprecated.since))
      throw new Error(`Public route '${key}' needs the day it was deprecated, as YYYY-MM-DD`)
    tags.add(route.tag)
    const path = route.path.replace(/:(\w+)/g, "{$1}")
    const parameters = [
      ...[...route.path.matchAll(/:(\w+)/g)].map((match) => ({
        name: match[1]!,
        in: "path",
        required: true,
        schema: { type: "string" },
      })),
      ...queryParameters(route.query, key),
      ...Object.entries(route.headers ?? {}).map(([name, header]) => ({
        name,
        in: "header",
        required: header.required ?? false,
        description: header.description,
        schema: { type: "string" },
      })),
    ]
    const content = route.stream
      ? { "text/event-stream": { schema: describe(route.stream, "output", key) } }
      : route.responseType
        ? { [route.responseType]: {} }
        : route.response
          ? { "application/json": { schema: describe(route.response, "output", key) } }
          : undefined
    const statuses = [route.status ?? (content ? 200 : 204)].flat()
    const description = [
      route.description,
      route.stream
        ? `Server-sent events named \`${Api.STREAM_EVENT}\`. Each \`data\` field holds one value of this schema as JSON.`
        : undefined,
    ]
      .filter(Boolean)
      .join("\n\n")
    const requestBody = route.requestType
      ? { required: true, content: { [route.requestType]: {} } }
      : route.body
        ? { required: true, content: { "application/json": { schema: describe(route.body, "input", key) } } }
        : undefined
    paths[path] = {
      ...paths[path],
      [route.method.toLowerCase()]: {
        operationId: key,
        summary: route.summary,
        ...(description ? { description } : {}),
        tags: [route.tag],
        ...(route.deprecated ? { deprecated: true, "x-deprecated-since": route.deprecated.since } : {}),
        security: options.security.of(key),
        ...(parameters.length ? { parameters } : {}),
        ...(requestBody ? { requestBody } : {}),
        responses: {
          ...Object.fromEntries(
            statuses.map((status) => [String(status), { description: "Success", ...(content ? { content } : {}) }]),
          ),
          default: { $ref: "#/components/responses/Error" },
        },
      },
    }
  }

  function queryParameters(query: z.ZodType | undefined, key: string) {
    if (!query) return []
    const schema = describe(query, "input", key) as { properties?: Record<string, Schema>; required?: string[] }
    return Object.entries(schema.properties ?? {}).map(([name, value]) => ({
      name,
      in: "query",
      required: schema.required?.includes(name) ?? false,
      schema: value,
    }))
  }

  const error = describe(ErrorBody.Info, "output", "error")
  return {
    openapi: "3.1.0",
    info: {
      title: "Yellow Duck API",
      version: VERSION,
      description: "Clients must ignore fields, and event types, that they do not know.",
    },
    servers: [{ url: options.server ?? "/" }],
    tags: [...tags].toSorted(compare).map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: options.security.schemes,
      responses: {
        Error: { description: "Every non-2xx response.", content: { "application/json": { schema: error } } },
      },
      schemas: Object.fromEntries(Object.entries(components).toSorted(([a], [b]) => compare(a, b))),
    },
  }
}

function attempt<T>(convert: () => T, key: string): T {
  try {
    return convert()
  } catch (cause) {
    throw new Error(`Route '${key}' has a schema that cannot be described: ${(cause as Error).message}`, { cause })
  }
}

/** Points `$defs` references at the components, under their final names. */
function relink(value: unknown, names: Map<string, string>): unknown {
  if (Array.isArray(value)) return value.map((item) => relink(item, names))
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => {
      if (key !== "$ref" || typeof item !== "string") return [key, relink(item, names)]
      const name = item.replace("#/$defs/", "")
      return [key, `#/components/schemas/${names.get(name) ?? name}`]
    }),
  )
}

/** By code unit, so the order never depends on the machine's locale. */
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
