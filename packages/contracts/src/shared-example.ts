export * as SharedExample from "./shared-example"

import { z } from "zod"

import { AgentTest } from "./agent-test"
import { Id } from "./id"
import { Score } from "./score"

/** Longest question, answer and note a person can share. */
export const MAX_TASK = 4000
export const MAX_ANSWER = 6000
export const MAX_NOTE = 1500

const task = z.string().trim().min(1).max(MAX_TASK)
const answer = z.string().trim().min(1).max(MAX_ANSWER)

/** What a person could share from one rated run, already cleaned. Nothing is stored until they agree. */
export const Preview = z.object({ task: z.string(), answer: z.string(), rating: Score.FeedbackRating })
export type Preview = z.infer<typeof Preview>

/** The text a person read, edited and agreed to share. */
export const ShareInput = z.strictObject({
  task,
  answer,
  /** What a good answer would have done. */
  note: z.string().trim().max(MAX_NOTE).optional(),
  consent: z.literal(true, "Agree to share this text first"),
})
export type ShareInput = z.infer<typeof ShareInput>

/** A shared example as stored. It names neither the run, the conversation nor the person. */
export const Info = z.object({
  id: Id.SharedExample,
  agentID: Id.Agent,
  task,
  answer,
  note: z.string().max(MAX_NOTE).optional(),
  rating: Score.FeedbackRating,
  createdAt: z.string(),
})
export type Info = z.infer<typeof Info>

/** A shared example with the test case drafted from it. The case is not saved until a builder saves it. */
export const Draft = Info.extend({ draft: AgentTest.CaseInput })
export type Draft = z.infer<typeof Draft>
