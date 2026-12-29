export * as ApiCompatibility from "./api-compatibility"

/**
 * Finds what a newer public OpenAPI document breaks in an older one, by the rule in docs/public-api.md. It reads the
 * documents `ApiDocument.create` writes, not any OpenAPI document. An empty list means a client of the old document
 * still works against the new one.
 */

/** How long a deprecated route stays before it may be removed. */
export const DEPRECATION_MONTHS = 6

/**
 * Operations (`METHOD /path`) a security fix removes before that time, each with why. The removal still raises the
 * major version.
 */
export const SECURITY_REMOVALS: Record<string, string> = {}

type Node = Record<string, any>
/** Whether a client sends the value or receives it. */
type Direction = "input" | "output"

const METHODS = ["get", "post", "put", "patch", "delete"]
const SCOPES = ["read", "write", "admin"]
/** Constraints on a request: a higher lower bound, or a lower upper bound, refuses what was accepted. */
const LOWER = ["minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties"]
const UPPER = ["maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties"]
const EXACT = ["pattern", "format", "multipleOf"]

export function breaking(
  base: Node,
  head: Node,
  options: { now?: Date; securityRemovals?: Record<string, string> } = {},
): string[] {
  const now = options.now ?? new Date()
  const securityRemovals = options.securityRemovals ?? SECURITY_REMOVALS
  const majorRaised = major(head) > major(base)
  const current = new Map(operations(head))
  return operations(base).flatMap(([name, operation]) => {
    const next = current.get(name)
    if (next) return compareOperation(name, operation, next)
    if (!securityRemovals[name]) {
      const since = operation["x-deprecated-since"]
      if (!since) return [`${name}: removed without being deprecated first`]
      const due = new Date(since)
      due.setUTCMonth(due.getUTCMonth() + DEPRECATION_MONTHS)
      if (now < due)
        return [
          `${name}: removed before ${due.toISOString().slice(0, 10)}, ${DEPRECATION_MONTHS} months after it was deprecated`,
        ]
    }
    return majorRaised ? [] : [`${name}: removed without raising the major version`]
  })

  function compareOperation(name: string, before: Node, after: Node): string[] {
    const problems: string[] = []
    if (before.operationId !== after.operationId) problems.push(`${name}: operationId changed`)
    problems.push(...security(name, before.security ?? [], after.security ?? []))

    const parameters = (operation: Node) =>
      new Map<string, Node>((operation.parameters ?? []).map((item: Node) => [`${item.in} ${item.name}`, item]))
    const old = parameters(before)
    const fresh = parameters(after)
    for (const [key, parameter] of old) {
      const next = fresh.get(key)
      if (!next) problems.push(`${name} ${key}: parameter removed`)
      else {
        if (next.required && !parameter.required) problems.push(`${name} ${key}: parameter became required`)
        problems.push(...schema(`${name} ${key}`, parameter.schema, next.schema, "input"))
      }
    }
    for (const [key, parameter] of fresh)
      if (!old.has(key) && parameter.required) problems.push(`${name} ${key}: new required parameter`)

    const sent: Node | undefined = before.requestBody
    const wanted: Node | undefined = after.requestBody
    if (sent && !wanted) problems.push(`${name}: request body removed`)
    if (wanted?.required && !sent?.required) problems.push(`${name}: request body became required`)
    if (sent && wanted) problems.push(...content(`${name} request`, sent.content, wanted.content, "input"))

    const statuses = new Set([...Object.keys(before.responses), ...Object.keys(after.responses)])
    for (const status of statuses) {
      const was = resolve(base, before.responses[status])
      const is = resolve(head, after.responses[status])
      if (!was) problems.push(`${name}: new response status ${status}`)
      else if (!is) problems.push(`${name}: response status ${status} removed`)
      else problems.push(...content(`${name} response ${status}`, was.content, is.content, "output"))
    }
    return problems
  }

  function content(at: string, before: Node = {}, after: Node = {}, direction: Direction) {
    return Object.entries(before).flatMap(([type, media]: [string, Node]) =>
      after[type]
        ? schema(at, media.schema, after[type].schema, direction)
        : [`${at}: ${type} is no longer ${direction === "input" ? "accepted" : "sent"}`],
    )
  }

  function schema(at: string, before: Node | undefined, after: Node | undefined, direction: Direction) {
    return compare(at, before ?? {}, after ?? {}, direction, new Set())
  }

  /** `open` holds the pairs of named schemas being compared, so a recursive shape ends. */
  function compare(at: string, before: Node, after: Node, direction: Direction, open: Set<string>): string[] {
    const olds = variants(base, before, open.size)
    const news = variants(head, after, open.size)
    const pair = before.$ref || after.$ref ? `${direction} ${before.$ref} ${after.$ref}` : undefined
    if (pair && open.has(pair)) return []
    const inside = pair ? new Set([...open, pair]) : open
    if (olds.length === 1 && news.length === 1) return single(at, olds[0]!, news[0]!, direction, inside)

    /** The differences from the closest of the candidates, or `missing` when none can be the same variant. */
    const closest = (candidates: [Node, Node][], missing: string) => {
      const results = candidates.filter(([a, b]) => sameKind(a, b)).map(([a, b]) => single(at, a, b, direction, inside))
      return results.length ? results.reduce((best, next) => (next.length < best.length ? next : best)) : [missing]
    }
    // A request must still be accepted by some variant. A response variant must have been one before, unless it is a
    // new tagged one, which clients ignore like a new event type.
    if (direction === "input")
      return olds.flatMap((old) =>
        closest(
          news.map((next) => [old, next]),
          `${at}: ${label(old)} is no longer accepted`,
        ),
      )
    return [
      ...news.flatMap((next) =>
        tags(next).length && !olds.some((old) => sameKind(old, next))
          ? []
          : closest(
              olds.map((old) => [old, next]),
              `${at}: may now be ${label(next)}`,
            ),
      ),
      ...olds
        .filter((old) => tags(old).length && !news.some((next) => sameKind(old, next)))
        .map((old) => `${at}: ${label(old)} removed`),
    ]
  }

  function single(at: string, before: Node, after: Node, direction: Direction, open: Set<string>): string[] {
    const problems: string[] = []
    const input = direction === "input"
    const was = types(before)
    const is = types(after)
    // A request may accept more than it did; a response may promise more than it did.
    const narrow = input ? was : is
    const wide = input ? is : was
    const fits = (type: string) => wide.includes(type) || (type === "integer" && wide.includes("number"))
    if (wide.length && (!narrow.length || !narrow.every(fits)))
      problems.push(`${at}: type changed from ${was.join("|") || "any"} to ${is.join("|") || "any"}`)

    const oldValues = values(before)
    const newValues = values(after)
    const gone = oldValues?.filter((value) => newValues && !newValues.includes(value)) ?? []
    if (gone.length) problems.push(`${at}: value ${gone.map((value) => JSON.stringify(value)).join(", ")} removed`)
    if (input && !oldValues && newValues) problems.push(`${at}: limited to fixed values`)
    if (!input && oldValues && !newValues) problems.push(`${at}: no longer limited to fixed values`)

    if (input) {
      for (const key of LOWER)
        if (after[key] !== undefined && !(after[key] <= before[key])) problems.push(`${at}: ${key} raised`)
      for (const key of UPPER)
        if (after[key] !== undefined && !(after[key] >= before[key])) problems.push(`${at}: ${key} lowered`)
      for (const key of EXACT)
        if (after[key] !== undefined && after[key] !== before[key]) problems.push(`${at}: ${key} changed`)
      if (after.additionalProperties === false && before.additionalProperties !== false)
        problems.push(`${at}: unknown fields are now refused`)
    }

    const oldFields: Node = before.properties ?? {}
    const newFields: Node = after.properties ?? {}
    for (const [field, value] of Object.entries(oldFields)) {
      if (!(field in newFields)) problems.push(`${at}.${field}: field removed`)
      else problems.push(...compare(`${at}.${field}`, value, newFields[field], direction, open))
    }
    const oldRequired: string[] = before.required ?? []
    const newRequired: string[] = after.required ?? []
    if (input)
      problems.push(
        ...newRequired
          .filter((field) => !oldRequired.includes(field))
          .map((field) => `${at}.${field}: became required`),
      )
    else
      problems.push(
        ...oldRequired
          .filter((field) => field in newFields && !newRequired.includes(field))
          .map((field) => `${at}.${field}: may now be absent`),
      )

    if (before.items || after.items)
      problems.push(...compare(`${at}[]`, before.items ?? {}, after.items ?? {}, direction, open))
    for (const key of ["prefixItems", "allOf"]) {
      const olds: Node[] = before[key] ?? []
      const news: Node[] = after[key] ?? []
      if (olds.length !== news.length) problems.push(`${at}: ${key} changed`)
      else
        olds.forEach((old, index) => problems.push(...compare(`${at}[${index}]`, old, news[index]!, direction, open)))
    }
    if (typeof before.additionalProperties === "object" || typeof after.additionalProperties === "object")
      problems.push(
        ...compare(`${at}.*`, before.additionalProperties || {}, after.additionalProperties || {}, direction, open),
      )
    return problems
  }
}

/** A required credential got stricter when some way of calling that worked no longer does. */
function security(name: string, before: Node[], after: Node[]) {
  if (!after.length) return []
  if (!before.length) return [`${name}: now needs a credential`]
  const rank = (scopes: string[]) => Math.max(-1, ...scopes.map((scope) => SCOPES.indexOf(scope)))
  return before.flatMap((old) => {
    const kept = after.some((next) =>
      Object.entries(next).every(
        ([scheme, scopes]) => scheme in old && rank(scopes as string[]) <= rank(old[scheme] as string[]),
      ),
    )
    return kept ? [] : [`${name}: ${Object.keys(old).join(" and ")} no longer enough`]
  })
}

function operations(document: Node): [string, Node][] {
  return Object.entries(document.paths as Node).flatMap(([path, item]: [string, Node]) =>
    METHODS.filter((method) => item[method]).map((method): [string, Node] => [
      `${method.toUpperCase()} ${path}`,
      item[method],
    ]),
  )
}

function major(document: Node) {
  return Number(String(document.info.version).split(".")[0])
}

/** What a `$ref` in the document points at. */
function resolve(document: Node, node: Node | undefined): Node | undefined {
  if (!node?.$ref) return node
  return resolve(
    document,
    String(node.$ref)
      .slice(2)
      .split("/")
      .reduce((value: Node, key) => value[key], document),
  )
}

/** A schema as the list of shapes it may take: references followed and nested unions flattened. */
function variants(document: Node, node: Node, depth: number): Node[] {
  const found = resolve(document, node)!
  const union: Node[] | undefined = found.anyOf ?? found.oneOf
  if (union && depth < 100) return union.flatMap((item) => variants(document, item, depth + 1))
  return [found]
}

function types(node: Node): string[] {
  if (node.type) return [node.type].flat()
  return node.properties ? ["object"] : []
}

function values(node: Node): unknown[] | undefined {
  return node.enum ?? (node.const === undefined ? undefined : [node.const])
}

/** The fields with fixed values, which tell one object variant from another. */
function tags(node: Node): [string, unknown[]][] {
  return Object.entries(node.properties ?? {}).flatMap(([field, value]: [string, any]): [string, unknown[]][] => {
    const fixed = values(value)
    return fixed ? [[field, fixed]] : []
  })
}

function sameKind(a: Node, b: Node) {
  const left = types(a)
  const right = types(b)
  const numeric = (type: string) => (type === "integer" ? "number" : type)
  if (left.length && right.length && !left.some((type) => right.map(numeric).includes(numeric(type)))) return false
  const other = new Map(tags(b))
  return tags(a).every(([field, fixed]) => other.get(field)?.some((value) => fixed.includes(value)) ?? true)
}

function label(node: Node) {
  const tagged = tags(node).map(([field, fixed]) => `${field}=${fixed.join("|")}`)
  return tagged.length ? `the variant ${tagged.join(", ")}` : `type ${types(node).join("|") || "any"}`
}
