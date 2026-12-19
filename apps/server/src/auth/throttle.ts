export * as Throttle from "./throttle"

import { RateLimit } from "@xone/builder/rate-limit"
import type { Settings } from "@xone/contracts/settings"

export type Limits = Settings.Info["rateLimit"]

export interface Subject {
  email: string
  ip: string | null
}

export interface Limiter {
  blocked(subject: Subject, now?: number): Promise<RateLimit.Status>
  fail(subject: Subject, now?: number): Promise<void>
  reset(subject: Subject): Promise<void>
}

function policy(limit: Limits["email"]): RateLimit.Policy {
  return {
    maxFailures: limit.maxFailures,
    windowMs: limit.windowSeconds * 1000,
    blockMs: limit.blockSeconds * 1000,
  }
}

/**
 * Sign-in/reset/invite throttling backed by a RateLimit store. Every attempt counts against both the normalized
 * email key and the socket IP key. A success clears the email key; IP failures keep counting across accounts.
 */
export function create(store: RateLimit.Store, limits: () => Limits, action: RateLimit.Action = "login"): Limiter {
  const keys = (subject: Subject) => ({
    email: RateLimit.key(action, "email", subject.email),
    ip: subject.ip ? RateLimit.key(action, "ip", subject.ip) : null,
  })
  return {
    async blocked(subject, now) {
      const target = keys(subject)
      const [byEmail, byIp] = await Promise.all([
        store.blocked(target.email, now),
        target.ip ? store.blocked(target.ip, now) : Promise.resolve({ blocked: false, retryAfterSeconds: 0 }),
      ])
      return {
        blocked: byEmail.blocked || byIp.blocked,
        retryAfterSeconds: Math.max(byEmail.retryAfterSeconds, byIp.retryAfterSeconds),
      }
    },
    async fail(subject, now) {
      const current = limits()
      const target = keys(subject)
      await Promise.all([
        store.fail(target.email, policy(current.email), now),
        target.ip ? store.fail(target.ip, policy(current.ip), now) : Promise.resolve(),
      ])
    },
    async reset(subject) {
      await store.reset(keys(subject).email)
    },
  }
}
