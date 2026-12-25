export * as Marketplace from "./marketplace"

import { z } from "zod"

import { Toolbox } from "./toolbox"

/** Stable id of one curated marketplace entry. */
export const EntryID = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, "Use lowercase letters, digits and -")
  .max(40)
export type EntryID = z.infer<typeof EntryID>

/** One reviewed connector offered to this install. Adding it copies a toolbox draft; nothing installs at runtime. */
export const Entry = z.object({
  id: EntryID,
  name: z.string(),
  title: z.string(),
  description: z.string(),
  category: Toolbox.Category,
  sourceKind: z.enum(["api", "mcp"]),
  hosts: z.array(Toolbox.Host).min(1),
  auth: z.array(Toolbox.AuthScheme).default([]),
})
export type Entry = z.infer<typeof Entry>

/** Result of adding a marketplace entry or creating a custom connection toolbox. */
export const Added = z.object({
  created: z.boolean(),
  toolbox: Toolbox.Detail,
})
export type Added = z.infer<typeof Added>

const CustomName = z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _")

const CustomAuth = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({ type: z.literal("bearer") }),
  z.object({
    type: z.literal("apiKey"),
    in: z.enum(["header", "query"]).default("header"),
    name: z
      .string()
      .min(1)
      .max(128)
      .regex(/^[A-Za-z0-9_.~-]+$/, "Use a header or query parameter name"),
  }),
])
export type CustomAuth = z.infer<typeof CustomAuth>

const CustomHttp = z.object({
  kind: z.literal("api"),
  name: CustomName,
  prefix: Toolbox.Prefix,
  description: z.string().default(""),
  baseUrl: z.url(),
  operationName: Toolbox.OperationName,
  operationDescription: z.string().min(1),
  method: Toolbox.HttpMethod,
  path: z.string().min(1),
  auth: CustomAuth.default({ type: "none" }),
})

const CustomMcp = z.object({
  kind: z.literal("mcp"),
  name: CustomName,
  prefix: Toolbox.Prefix,
  description: z.string().default(""),
  url: z.url().refine((url) => !url.includes("${env:"), "The URL cannot use ${env:NAME}; put secrets in headers"),
})

/** Guided create of an HTTP API or remote MCP toolbox. Never publishes. */
export const CustomInput = z.discriminatedUnion("kind", [CustomHttp, CustomMcp])
export type CustomInput = z.infer<typeof CustomInput>
