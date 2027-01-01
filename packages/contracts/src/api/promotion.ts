export * as PromotionRoutes from "./promotion"

import { z } from "zod"

import { JobRequest } from "../job-request"
import { Promotion } from "../promotion"

export const promotion = {
  preview: {
    method: "POST",
    path: "/api/agents/:agentID/promotion/preview",
    body: Promotion.RequestInput,
    response: Promotion.Confirmation,
  },
  submit: {
    method: "POST",
    path: "/api/agents/:agentID/promotion",
    body: Promotion.RequestInput,
    response: Promotion.Info,
  },
  list: { method: "GET", path: "/api/promotions", response: z.array(Promotion.Info) },
  get: { method: "GET", path: "/api/promotions/:promotionID", response: Promotion.Info },
  update: {
    method: "PUT",
    path: "/api/promotions/:promotionID",
    body: Promotion.UpdateInput,
    response: Promotion.Info,
  },
  test: {
    method: "POST",
    path: "/api/promotions/:promotionID/test",
    body: Promotion.TestInput,
    response: Promotion.Info,
  },
  withdraw: { method: "POST", path: "/api/promotions/:promotionID/withdraw", response: Promotion.Info },
  decide: {
    method: "POST",
    path: "/api/promotions/:promotionID/decision",
    body: Promotion.DecisionInput,
    response: Promotion.Info,
  },
} as const

export const jobRequest = {
  create: { method: "POST", path: "/api/agent-requests", body: JobRequest.Description, response: JobRequest.Info },
  list: { method: "GET", path: "/api/agent-requests", response: z.array(JobRequest.Info) },
  get: { method: "GET", path: "/api/agent-requests/:requestID", response: JobRequest.Info },
} as const
