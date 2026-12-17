export * as Revision from "./revision"

/** A stored configuration value and the optimistic revision it was read at. */
export interface Entry<T> {
  value: T
  revision: number
}

/** Thrown by a configuration store when a compare-and-swap update loses to another writer. */
export class ConflictError extends Error {
  override name = "ConfigConflict"
  constructor(
    message: string,
    /** The latest stored entry, or undefined when the row is gone. */
    readonly current?: Entry<unknown>,
  ) {
    super(message)
  }
}
