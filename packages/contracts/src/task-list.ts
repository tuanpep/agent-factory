export * as TaskList from "./task-list"

import { z } from "zod"

export const OBJECTIVE_CHARS = 1000
export const MAX_ITEMS = 50
export const ITEM_CHARS = 300

export const Status = z.enum(["open", "doing", "done", "dropped"])
export type Status = z.infer<typeof Status>

export const Item = z.object({ text: z.string().max(ITEM_CHARS), status: Status })
export type Item = z.infer<typeof Item>

/** A session's task list as it is saved. An empty objective and no items is a cleared list. */
export const Value = z.object({
  objective: z.string().max(OBJECTIVE_CHARS),
  /** Array order is task order. */
  items: z.array(Item).max(MAX_ITEMS),
  /** Who saved it. */
  by: z.enum(["agent", "person"]),
  /** Untrusted input reached what is in it. */
  tainted: z.boolean(),
})
export type Value = z.infer<typeof Value>

export const Info = Value.extend({
  /** Goes up by one with every save and never starts over. A session that never saved a list is at 0. */
  revision: z.number().int().nonnegative(),
})
export type Info = z.infer<typeof Info>

/** A person's save of the whole list, made against the revision they read. An empty objective and no items clears it. */
export const EditInput = Value.pick({ objective: true, items: true }).extend({ revision: Info.shape.revision })
export type EditInput = z.infer<typeof EditInput>

/** What a session that never saved a list reads as. */
export function empty(): Info {
  return { revision: 0, objective: "", items: [], by: "person", tainted: false }
}
