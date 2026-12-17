export * as Database from "./database"

import { SQL } from "bun"

/**
 * Safe defaults for ordinary store queries. A connection or transaction that waits longer is a bug; longer
 * operations (migrations) pass their own explicit budget through `transaction`.
 */
export const DEFAULTS = {
  statementTimeout: "15s",
  lockTimeout: "3s",
  idleInTransactionTimeout: "10s",
} as const

export interface Timeouts {
  statementTimeout?: string
  lockTimeout?: string
  idleInTransactionTimeout?: string
}

export interface Options extends Timeouts {
  max?: number
}

/** Opens a PostgreSQL pool whose connections start with bounded statement, lock and idle-transaction waits. */
export function open(url: string, options: Options = {}): SQL {
  const timeouts = resolve(options)
  return new SQL({
    url,
    ...(options.max === undefined ? {} : { max: options.max }),
    connection: {
      statement_timeout: timeouts.statementTimeout,
      lock_timeout: timeouts.lockTimeout,
      idle_in_transaction_session_timeout: timeouts.idleInTransactionTimeout,
    },
  })
}

/** Runs work in one transaction with local timeout defaults, used instead of `sql.begin` for multi-write operations. */
export function transaction<T>(sql: SQL, work: (tx: SQL) => Promise<T>, timeouts: Timeouts = {}): Promise<T> {
  const resolved = resolve(timeouts)
  return sql.begin(async (tx) => {
    await tx`SELECT set_config('statement_timeout', ${resolved.statementTimeout}, true),
      set_config('lock_timeout', ${resolved.lockTimeout}, true),
      set_config('idle_in_transaction_session_timeout', ${resolved.idleInTransactionTimeout}, true)`
    return work(tx)
  })
}

function resolve(timeouts: Timeouts) {
  return {
    statementTimeout: timeouts.statementTimeout ?? DEFAULTS.statementTimeout,
    lockTimeout: timeouts.lockTimeout ?? DEFAULTS.lockTimeout,
    idleInTransactionTimeout: timeouts.idleInTransactionTimeout ?? DEFAULTS.idleInTransactionTimeout,
  }
}
