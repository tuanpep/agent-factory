export * as Artifact from "./artifact"

import { z } from "zod"

export const Info = z.object({
  id: z.string().min(1),
  filename: z.string().min(1),
  mediaType: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
})
export type Info = z.infer<typeof Info>
