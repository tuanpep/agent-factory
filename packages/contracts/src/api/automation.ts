export * as AutomationRoutes from "./automation"

import { z } from "zod"

import { Channel } from "../channel"
import { Integration } from "../integration"
import { Run } from "../run"
import { Trigger } from "../trigger"
import { Workspace } from "../workspace"

export const trigger = {
  list: { method: "GET", path: "/api/agents/:agentID/triggers", response: z.array(Trigger.Info) },
  create: {
    method: "POST",
    path: "/api/agents/:agentID/triggers",
    body: Trigger.CreateInput,
    response: Trigger.Result,
  },
  update: {
    method: "PUT",
    path: "/api/agents/:agentID/triggers/:triggerID",
    body: Trigger.UpdateInput,
    response: Trigger.Result,
  },
  remove: { method: "DELETE", path: "/api/agents/:agentID/triggers/:triggerID" },
  rotate: { method: "POST", path: "/api/agents/:agentID/triggers/:triggerID/rotate", response: Trigger.Result },
  /**
   * Public route: the trigger's secret in `Trigger.WEBHOOK_SECRET_HEADER` authenticates the call, and the JSON
   * object body is rendered into the trigger's task template. Unknown triggers and bad secrets both answer 404.
   * Bodies are capped at `Trigger.WEBHOOK_MAX_BODY_BYTES`; signed triggers also require the timestamp and HMAC
   * signature headers, and each trigger enforces its rate and concurrency limits.
   */
  webhook: {
    method: "POST",
    path: "/api/triggers/webhook/:triggerID",
    body: Trigger.WebhookBody,
    response: Run.Info,
  },
} as const

export const agentKey = {
  list: { method: "GET", path: "/api/agents/:agentID/keys", response: z.array(Trigger.Key) },
  create: {
    method: "POST",
    path: "/api/agents/:agentID/keys",
    body: Trigger.KeyCreateInput,
    response: Trigger.KeyResult,
  },
  revoke: { method: "POST", path: "/api/agents/:agentID/keys/:keyID/revoke", response: Trigger.Key },
} as const

/** Bindings that let an external caller start one published version and read its own runs. */
export const integration = {
  list: { method: "GET", path: "/api/agents/:agentID/bindings", response: z.array(Integration.Binding) },
  create: {
    method: "POST",
    path: "/api/agents/:agentID/bindings",
    body: Integration.BindingInput,
    response: Integration.Binding,
  },
  revoke: {
    method: "POST",
    path: "/api/agents/:agentID/bindings/:bindingID/revoke",
    response: Integration.Binding,
  },
  /** A bound agent key reads the run one of its own requests started. */
  status: { method: "GET", path: "/api/integration/requests/:requestID", response: Integration.Status },
} as const

/** Messaging channels: admin-made bindings and sender mappings, and the signed route a channel posts events to. */
export const channel = {
  list: { method: "GET", path: "/api/channels", query: Workspace.ListQuery, response: z.array(Channel.Binding) },
  create: { method: "POST", path: "/api/channels", body: Channel.BindingInput, response: Channel.Binding },
  disable: { method: "POST", path: "/api/channels/:channelID/disable", response: Channel.Binding },
  enable: { method: "POST", path: "/api/channels/:channelID/enable", response: Channel.Binding },
  senders: { method: "GET", path: "/api/channels/:channelID/senders", response: z.array(Channel.Sender) },
  addSender: {
    method: "POST",
    path: "/api/channels/:channelID/senders",
    body: Channel.SenderInput,
    response: Channel.Sender,
  },
  removeSender: { method: "DELETE", path: "/api/channels/:channelID/senders/:senderID" },
  events: { method: "POST", path: "/api/channels/:channelID/events", body: Channel.Event, response: Channel.Ack },
} as const
