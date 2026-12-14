export * as Library from "./library"

import { z } from "zod"

import { Id } from "./id"

/** A skill the model reads on demand. */
export const Skill = z.object({
  id: Id.Skill,
  /** Unique. */
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]*$/i, "Use letters, digits, - and _"),
  /** Shown to the model so it knows when to read the body. */
  description: z.string().default(""),
  body: z.string(),
  enabled: z.boolean().default(true),
})
export type Skill = z.infer<typeof Skill>

export const SkillInput = Skill.omit({ id: true })
export type SkillInput = z.infer<typeof SkillInput>

/** A named block of instructions an agent includes in front of its prompt. */
export const Instruction = z.object({
  id: Id.Instruction,
  /** Unique. */
  name: z.string().regex(/^[a-z0-9][a-z0-9_.-]*$/i, "Use letters, digits, - . and _"),
  body: z.string(),
  enabled: z.boolean().default(true),
})
export type Instruction = z.infer<typeof Instruction>

export const InstructionInput = Instruction.omit({ id: true })
export type InstructionInput = z.infer<typeof InstructionInput>
