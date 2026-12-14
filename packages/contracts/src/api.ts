export * as Api from "./api"

import { z } from "zod"

import { Agent } from "./agent"
import { Chat } from "./chat"
import { Event } from "./event"
import { Health } from "./health"
import { Permission } from "./permission"
import { Run } from "./run"
import { Session } from "./session"

/**
 * Every route the server answers, grouped by domain. Server handlers and the client both read these,
 * so a path or a body shape is defined once. `stream` routes answer with server-sent events whose
 * `id` is the event's `seq` (absent for live-only events) and whose `data` is one `stream` value.
 */
export const routes = {
  health: {
    get: { method: "GET", path: "/api/health", response: Health.Info },
  },
  agent: {
    list: { method: "GET", path: "/api/agents", response: z.array(Agent.Summary) },
  },
  chat: {
    send: { method: "POST", path: "/api/chat", body: Chat.Input, response: Chat.Reply },
    reset: { method: "DELETE", path: "/api/chat" },
  },
  run: {
    list: { method: "GET", path: "/api/runs", response: z.array(Run.Info) },
    create: { method: "POST", path: "/api/runs", body: Run.CreateInput, response: Run.Info },
    get: { method: "GET", path: "/api/runs/:runID", response: Run.Info },
    /** Replays stored events after `?after=<seq>` (or Last-Event-ID), then follows live ones until the run finishes. */
    events: { method: "GET", path: "/api/runs/:runID/events", stream: Event.Streamed },
    cancel: { method: "POST", path: "/api/runs/:runID/cancel" },
  },
  session: {
    list: { method: "GET", path: "/api/sessions", response: z.array(Session.Info) },
    create: { method: "POST", path: "/api/sessions", body: Session.CreateInput, response: Session.Info },
    get: {
      method: "GET",
      path: "/api/sessions/:sessionID",
      response: z.object({ session: Session.Info, runs: z.array(Run.Info) }),
    },
  },
  permission: {
    list: { method: "GET", path: "/api/permissions", response: z.array(Permission.Request) },
    reply: { method: "POST", path: "/api/permissions/:requestID/reply", body: Permission.ReplyInput },
    rules: { method: "GET", path: "/api/permissions/rules", response: z.array(Permission.SavedRule) },
    forget: { method: "DELETE", path: "/api/permissions/rules/:ruleID" },
  },
} as const

/** The SSE event name every stream route uses. */
export const STREAM_EVENT = "event"

/** Fills `:param` segments of a route path. */
export function path(template: string, params: Record<string, string> = {}) {
  return template.replace(/:(\w+)/g, (_, name: string) => encodeURIComponent(params[name] ?? ""))
}
