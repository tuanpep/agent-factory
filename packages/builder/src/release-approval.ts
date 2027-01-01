export * as ReleaseApproval from "./release-approval"

/** One person's decision on a version. */
export interface Decision {
  by: string
  byName: string
  at: string
  note: string | null
  /** The route the decision came through. A change request keeps its own review in the queue. */
  source: "change" | "queue" | "review"
}

/** Stored beside a published agent or toolbox version. A version without it was published before approvals existed. */
export interface Governance {
  /** Everyone who saved a draft of the version, or asked for it to be published. None of them may approve it. */
  contributors: string[]
  /** Drafts saved before contributors were recorded are missing from the list. */
  incomplete?: boolean
  /** The toolbox draft this published version holds, so later drafts start a new list of contributors. */
  covers?: number
  /** A builder published it while workspace isolation was on, so it goes live only on another person's approval. */
  secondPerson?: boolean
  approval?: Decision
  rejection?: Decision
}

/** An approval by a contributor, possible only while observing, never counts. */
export function approved(governance: Governance | undefined): boolean {
  const approval = governance?.approval
  return !!approval && !governance.contributors.includes(approval.by)
}

export const unique = (ids: Iterable<string | null | undefined>): string[] =>
  [...new Set([...ids].filter((id): id is string => !!id && id !== "system"))].toSorted()

export const CONTRIBUTOR_REFUSAL =
  "You built or changed this version, so you cannot approve it. Another person with the approver duty must decide."
