export * as PersonalAgent from "./personal-agent"

import { z } from "zod"

import { AgentSpec } from "./agent-spec"
import { Id } from "./id"

/** What a signed-in person may do with personal agents. */
export const Rights = z.object({
  create: z.boolean(),
  submit: z.boolean(),
  schedule: z.boolean(),
  /** Who can change this, when something is refused. */
  message: z.string().optional(),
  /** The person's own teams, which an agent may be shared with. */
  teams: z.array(z.object({ id: Id.Team, name: z.string() })).default([]),
})
export type Rights = z.infer<typeof Rights>

const ToolChoice = z.strictObject({
  toolbox: Id.Toolbox,
  /** Operation names. Unset takes every read operation the toolbox has. */
  tools: z.array(z.string().min(1).max(200)).max(100).optional(),
})

/** All a person sets on their own agent. Everything else is advanced and stays in Studio. */
export const Input = z.strictObject({
  name: AgentSpec.Name,
  description: z.string().max(2000).default(""),
  prompt: z.string().trim().min(1, "Write the instructions").max(20_000),
  tools: z.array(ToolChoice).max(20).default([]),
  knowledgeBases: z.array(Id.KnowledgeBase).max(20).default([]),
  /** Saved only to be tried: hidden from lists, replaced by the next one and removed after a day unless kept. */
  trial: z.boolean().default(false),
})
export type Input = z.infer<typeof Input>

export const Summary = z.object({ id: Id.Agent, name: z.string(), description: z.string() })
export type Summary = z.infer<typeof Summary>

/** What the saved agent can really read. It changes nothing. */
export const Access = z.object({
  tools: z.array(z.object({ name: z.string(), description: z.string() })),
  knowledgeBases: z.array(z.object({ id: Id.KnowledgeBase, name: z.string() })),
})
export type Access = z.infer<typeof Access>

export const Detail = Summary.extend({
  prompt: z.string(),
  tools: z.array(ToolChoice),
  knowledgeBases: z.array(Id.KnowledgeBase),
  trial: z.boolean(),
  access: Access,
})
export type Detail = z.infer<typeof Detail>

/** The tools and knowledge bases this person's agent may use. */
export const Resources = z.object({
  toolboxes: z.array(
    z.object({
      toolbox: Id.Toolbox,
      name: z.string(),
      operations: z.array(z.object({ operation: z.string(), tool: z.string(), description: z.string() })),
    }),
  ),
  knowledgeBases: z.array(z.object({ id: Id.KnowledgeBase, name: z.string(), description: z.string() })),
})
export type Resources = z.infer<typeof Resources>

export const SuggestInput = z.strictObject({
  description: z.string().trim().min(1, "Describe the agent").max(4000),
})
export type SuggestInput = z.infer<typeof SuggestInput>

const timeZone = z
  .string()
  .max(100)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en-US", { timeZone: zone })
      return true
    } catch {
      return false
    }
  }, "Use a time zone such as Europe/Paris")

export const Frequency = z.enum(["daily", "weekly"])
export type Frequency = z.infer<typeof Frequency>

export const ScheduleInput = z
  .strictObject({
    frequency: Frequency,
    /** Wall clock time in `timeZone`, as `HH:MM`. */
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a time such as 09:00"),
    /** 0 is Sunday. Weekly schedules need it. */
    weekday: z.number().int().min(0).max(6).optional(),
    timeZone,
    task: z.string().trim().min(1, "Describe the task").max(8000),
    enabled: z.boolean().default(true),
  })
  .refine((input) => input.frequency === "daily" || input.weekday !== undefined, {
    path: ["weekday"],
    message: "Choose a day of the week",
  })
export type ScheduleInput = z.infer<typeof ScheduleInput>

export const Schedule = z.object({
  id: Id.Trigger,
  frequency: Frequency,
  time: z.string(),
  weekday: z.number().int().optional(),
  timeZone: z.string(),
  task: z.string(),
  enabled: z.boolean(),
  nextRunAt: z.string().optional(),
})
export type Schedule = z.infer<typeof Schedule>
