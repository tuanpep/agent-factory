export * as PersonalAgentRoutes from "./personal-agent"

import { z } from "zod"

import { AgentSuggestion } from "../agent-suggestion"
import { PersonalAgent } from "../personal-agent"

/** A person's own agents. Nothing here reaches a shared agent or anyone else's. */
export const personalAgent = {
  list: { method: "GET", path: "/api/personal-agents", response: z.array(PersonalAgent.Summary) },
  resources: { method: "GET", path: "/api/personal-agents/resources", response: PersonalAgent.Resources },
  /** Proposes an agent limited to read tools the caller can use. Saves nothing. */
  suggest: {
    method: "POST",
    path: "/api/personal-agents/suggest",
    body: PersonalAgent.SuggestInput,
    response: AgentSuggestion.Info,
  },
  create: { method: "POST", path: "/api/personal-agents", body: PersonalAgent.Input, response: PersonalAgent.Detail },
  get: { method: "GET", path: "/api/personal-agents/:agentID", response: PersonalAgent.Detail },
  update: {
    method: "PUT",
    path: "/api/personal-agents/:agentID",
    body: PersonalAgent.Input,
    response: PersonalAgent.Detail,
  },
  remove: { method: "DELETE", path: "/api/personal-agents/:agentID" },
  schedules: {
    method: "GET",
    path: "/api/personal-agents/:agentID/schedules",
    response: z.array(PersonalAgent.Schedule),
  },
  createSchedule: {
    method: "POST",
    path: "/api/personal-agents/:agentID/schedules",
    body: PersonalAgent.ScheduleInput,
    response: PersonalAgent.Schedule,
  },
  updateSchedule: {
    method: "PUT",
    path: "/api/personal-agents/:agentID/schedules/:triggerID",
    body: PersonalAgent.ScheduleInput,
    response: PersonalAgent.Schedule,
  },
  removeSchedule: { method: "DELETE", path: "/api/personal-agents/:agentID/schedules/:triggerID" },
} as const
